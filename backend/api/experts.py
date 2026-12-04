"""Эксперты и агенты. Числа считает алгоритм и возвращает всегда; толкование ИИ — только если модель доступна
и страж его принял. Недоступная модель — не 500, а ответ 200 с llmStatus off/unavailable («ручной режим»).

Предложенные ИИ нити сохраняются в состоянии со статусом proposed: на доске они пунктир, агентам не видны,
пока человек не подтвердит. Разбор показания ничего не записывает.
"""
from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException

from backend.agents import context as ctx
from backend.agents.bpa_agent import explain_bpa, explain_drip
from backend.agents.chem_agent import explain_chem
from backend.agents.detective_agent import propose_hypotheses
from backend.agents.llm import LlmUnavailable
from backend.agents.parser_agent import is_fallback, parse_statement
from backend.agents.review_agent import review_version
from backend.agents.runner import Runtime, thread_from_proposal
from backend.api.analysis import version_reviews
from backend.api.deps import case_or_404, get_runtime, get_storage, unprocessable
from backend.api.names import Names
from backend.experts import bpa, chem
from backend.rules.events import build_report as physics_report
from backend.rules.verifier import check_claim
from backend.storage import Storage
from contracts import (
    BpaRequest, Case, CaseState, ChemRequest, DetectiveResponse, Draft, ExpertResponse, ParseResponse,
    PresumptiveResult, ReviewRequest, Thread, VersionReview,
)

router = APIRouter(prefix="/api/cases/{case_id}")

EXPERT_DEPTH = 1
DETECTIVE_DEPTH = 2


def _status(e: LlmUnavailable) -> str:
    return "off" if e.kind == "off" else "unavailable"


def _store_proposals(storage: Storage, case: Case, threads: list[Thread], agent: str) -> list[Thread]:
    """Добавить нити ИИ как proposed. Нить, по которой человек уже решил, не перезаписывается."""
    if not threads:
        return []
    with storage.edit_state(case.id) as state:
        known = {t.id for t in storage.threads(case, state)}
        new = [t for t in threads if t.id not in known]
        state.threads.extend(new)
    if new:
        storage.log_event(case.id, "threads_proposed", agent=agent, threadIds=[t.id for t in new])
    return new


def _proposals_to_threads(case: Case, response: ExpertResponse) -> list[Thread]:
    existing = set(case.index()) | {t.id for t in case.board.threads}
    out = []
    for p in response.proposedThreads:
        t = thread_from_proposal(p, existing)
        existing.add(t.id)
        out.append(t)
    return out


# --- эксперт по крови -------------------------------------------------------------


@router.post("/experts/bpa", response_model=ExpertResponse, response_model_by_alias=True)
def run_bpa(case_id: str, body: BpaRequest, storage: Storage = Depends(get_storage),
            rt: Runtime = Depends(get_runtime)) -> ExpertResponse:
    case, state = _case_state(storage, case_id)
    pattern = case.get("patterns", body.patternId)
    if pattern is None:
        raise HTTPException(404, f"узор {body.patternId} не найден")
    try:
        result = bpa.solve_origin(case, pattern.id) if pattern.kind == "impact" else bpa.drip_direction(case, pattern.id)
    except ValueError as e:
        raise unprocessable(str(e)) from e
    focus = [pattern.id, *result.stainIds]
    context = ctx.build_context(case, state, focus, depth=EXPERT_DEPTH)
    if pattern.kind == "impact":
        response = explain_bpa(case, result, context, rt)
    else:
        response = explain_drip(case, result, context, rt)
    _store_proposals(storage, case, _proposals_to_threads(case, response), "bpa")
    return response


# --- химик --------------------------------------------------------------------------


def _chem_results(case: Case, sample_id: str):
    has_gcms = any(r.method == "gcms" and r.reviewed and r.sampleId == sample_id for r in case.labResults)
    match = chem.match_spectrum(case, sample_id) if has_gcms else None
    tests = dict.fromkeys(r.test for r in case.labResults
                          if r.method == "presumptive" and r.reviewed and r.sampleId == sample_id)
    presumptive: list[PresumptiveResult] = [chem.presumptive(case, sample_id, t) for t in tests]
    return match, presumptive


@router.post("/experts/chem", response_model=ExpertResponse, response_model_by_alias=True)
def run_chem(case_id: str, body: ChemRequest, storage: Storage = Depends(get_storage),
             rt: Runtime = Depends(get_runtime)) -> ExpertResponse:
    case, state = _case_state(storage, case_id)
    if case.get("samples", body.sampleId) is None:
        raise HTTPException(404, f"образец {body.sampleId} не найден")
    try:
        match, presumptive = _chem_results(case, body.sampleId)
    except (ValueError, FileNotFoundError) as e:
        raise unprocessable(str(e)) from e
    lab_ids = [r.id for r in case.labResults if r.sampleId == body.sampleId and r.reviewed]
    context = ctx.build_context(case, state, [body.sampleId, *lab_ids], depth=EXPERT_DEPTH)
    response = explain_chem(case, match, presumptive, context, rt)
    _store_proposals(storage, case, _proposals_to_threads(case, response), "chem")
    return response


# --- разбор показания ------------------------------------------------------------------


@router.post("/statements/{statement_id}/parse", response_model=ParseResponse, response_model_by_alias=True)
def parse(case_id: str, statement_id: str, storage: Storage = Depends(get_storage),
          rt: Runtime = Depends(get_runtime)) -> ParseResponse:
    """Черновик утверждений. Ничего не записывает: принятые утверждения сохраняет PUT clarifications."""
    case = case_or_404(storage, case_id)
    st = case.get("statements", statement_id)
    if st is None:
        raise HTTPException(404, f"показание {statement_id} не найдено")
    try:
        draft = parse_statement(case, statement_id, rt)
    except LlmUnavailable as e:
        return ParseResponse(draft=Draft(statementId=statement_id), llmStatus=_status(e),
                             note=f"Ручной режим: {e}. Утверждения можно добавить вручную.")
    if is_fallback(draft):
        return ParseResponse(draft=draft, llmStatus="fallback", note="Страж отклонил разбор: разберите показание вручную.")
    return ParseResponse(draft=draft, llmStatus="ok")


# --- детектив -----------------------------------------------------------------------------


def _expert_results(case: Case) -> list[dict[str, Any]]:
    """Короткие результаты всех экспертов для детектива: только числа алгоритма, без облака точек."""
    out: list[dict[str, Any]] = []
    for p in case.patterns:
        try:
            if p.kind == "impact":
                r = bpa.solve_origin(case, p.id)
                out.append({"expert": "bpa", "patternId": p.id, "medianMm": r.medianMm, "p5Mm": r.p5Mm,
                            "p95Mm": r.p95Mm, "heightRangeMm": r.heightRangeMm, "warnings": r.warnings})
            else:
                d = bpa.drip_direction(case, p.id)
                out.append({"expert": "bpa", "patternId": p.id, "directionXZ": d.directionXZ,
                            "resultantLength": d.resultantLength})
        except ValueError as e:
            out.append({"expert": "bpa", "patternId": p.id, "error": str(e)})
    for s in case.samples:
        try:
            match, presumptive = _chem_results(case, s.id)
        except (ValueError, FileNotFoundError) as e:
            out.append({"expert": "chem", "sampleId": s.id, "error": str(e)})
            continue
        if match:
            out.append({"expert": "chem", "sampleId": s.id, "labResultId": match.labResultId,
                        "hits": [h.model_dump(mode="json") for h in match.hits]})
        for pr in presumptive:
            out.append({"expert": "chem", "sampleId": s.id, "test": pr.test, "result": pr.result,
                        "labResultIds": pr.labResultIds, "meaning": pr.meaning})
    return out


def _contradictions(case: Case, state: CaseState) -> list[dict[str, Any]]:
    """Принятые утверждения из показаний, которые материалы опровергают или по которым материалы спорят."""
    out = []
    for c in state.clarifications:
        r = check_claim(case, c.claim)
        if r.status in ("contradicted", "source_conflict"):
            out.append({"clarificationId": c.id, "statementId": c.statementId, "quote": c.quote,
                        "claim": c.claim.model_dump(mode="json", by_alias=True), "status": r.status,
                        "reason": r.reason, "sourceIds": r.sourceIds})
    return out


def _physics_facts(case: Case) -> list[dict[str, Any]]:
    """Физика по уликам без версий: высота головы в момент удара и механизмы, которые её дают."""
    return [{"patternId": f.patternId, "text": f.text, "aboveSupportMm": f.aboveSupportMm, "compatible": f.compatible}
            for f in physics_report(case, []).facts]


def _evidence(case: Case, state: CaseState) -> dict[str, Any]:
    """Улики без версий — один и тот же вход детектива на обоих этапах: предложить версии и сверить версию.

    Версии криминалиста (state.hypotheses) сюда не входят: модель читает их отдельно и только на этапе сверки.
    """
    focus = [o.id for o in case.objects if o.kind == "person"] + [s.id for s in case.statements]
    return ctx.build_context(case, state, focus, depth=DETECTIVE_DEPTH, include_rest=True, results=_expert_results(case),
                             contradictions=_contradictions(case, state), physics=_physics_facts(case))


@router.post("/detective/propose", response_model=DetectiveResponse, response_model_by_alias=True)
def detective(case_id: str, storage: Storage = Depends(get_storage),
              rt: Runtime = Depends(get_runtime)) -> DetectiveResponse:
    """Этап А: черновик версий и проверок только по уликам. Версии не сохраняются: принятые эксперт отправляет в PUT hypotheses."""
    case, state = _case_state(storage, case_id)
    try:
        out = propose_hypotheses(case, _evidence(case, state), rt)
    except LlmUnavailable as e:
        return DetectiveResponse(llmStatus=_status(e))
    _store_proposals(storage, case, out["proposedThreads"], "detective")
    return DetectiveResponse.model_validate(out)


@router.post("/detective/review", response_model=VersionReview, response_model_by_alias=True)
def detective_review(case_id: str, body: ReviewRequest, storage: Storage = Depends(get_storage),
                     rt: Runtime = Depends(get_runtime)) -> VersionReview:
    """Этап Б: сверить версию криминалиста с уликами. Вывод алгоритма есть всегда, мнение ИИ — отдельно и только
    если модель доступна и страж его принял. Ничего не сохраняет: это подсказка эксперту, а не решение."""
    case, state = _case_state(storage, case_id)
    h = next((x for x in state.hypotheses if x.id == body.hypothesisId), None)
    if h is None:
        raise HTTPException(404, f"версия {body.hypothesisId} не найдена среди принятых")
    review = next(r for r in version_reviews(case, state.hypotheses) if r.hypothesisId == h.id)
    try:
        out = review_version(case, h, review.server, _evidence(case, state), Names(case).claim, rt)
    except LlmUnavailable as e:
        return review.model_copy(update={"llmStatus": _status(e)})
    return review.model_copy(update=out)


def _case_state(storage: Storage, case_id: str) -> tuple[Case, CaseState]:
    case_or_404(storage, case_id)
    return storage.state_with_threads(case_id)
