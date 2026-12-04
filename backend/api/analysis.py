"""Проверка утверждений, принятые версии, матрица ACH, физика событий, сверка версий с уликами и «что проверить дальше».
Только алгоритм, без модели."""
from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends
from pydantic import TypeAdapter, ValidationError

from backend.api.deps import case_or_404, get_storage, unprocessable
from backend.api.names import Names
from backend.rules.ach import build_matrix
from backend.rules.events import build_report
from backend.rules.next_checks import rank_checks
from backend.rules.review import server_reviews
from backend.rules.verifier import RuleContext, check_claim
from backend.storage import Storage
from contracts import (
    AchMatrix, Case, Claim, ClaimCheckItem, ClaimCheckRequest, ClaimCheckResponse, ClaimDraft, Hypothesis,
    HypothesesUpdate, PhysicsReport, RankedCheck, VersionReview, claim_from_draft, claim_ref_errors,
)
from contracts.timeutil import NeedsClarification, TimeOutOfScene

router = APIRouter(prefix="/api/cases/{case_id}")

_CLAIM = TypeAdapter(Claim)
_DRAFT = TypeAdapter(ClaimDraft)


def _first_line(e: Exception) -> str:
    if isinstance(e, ValidationError):
        err = e.errors()[0]
        where = ".".join(str(x) for x in err.get("loc", ()))
        return f"{where}: {err.get('msg')}" if where else str(err.get("msg"))
    return str(e).splitlines()[0]


def to_claim(case: Case, raw: dict[str, Any]) -> ClaimCheckItem | Claim:
    """Claim с секундами или черновик со временем «ЧЧ:ММ» → Claim. Время переводит сервер, а не ИИ."""
    try:
        claim = _CLAIM.validate_python(raw)
    except ValidationError as as_claim:
        try:
            draft = _DRAFT.validate_python(raw)
        except ValidationError:
            return ClaimCheckItem(error=_first_line(as_claim))
        refs = claim_ref_errors(case, draft)
        if refs:
            return ClaimCheckItem(error="; ".join(refs))
        try:
            claim = claim_from_draft(case, draft)
        except NeedsClarification as e:
            return ClaimCheckItem(clarify=e.fields, error="нужно уточнить время: " + ", ".join(e.fields))
        except (TimeOutOfScene, ValidationError, ValueError) as e:
            return ClaimCheckItem(error=_first_line(e))
    refs = claim_ref_errors(case, claim)
    if refs:
        return ClaimCheckItem(claim=claim, error="; ".join(refs))
    return claim


@router.post("/claims/check", response_model=ClaimCheckResponse, response_model_by_alias=True)
def check_claims(case_id: str, body: ClaimCheckRequest, storage: Storage = Depends(get_storage)) -> ClaimCheckResponse:
    """Каждое утверждение проверяется отдельно: ошибка в одном не мешает остальным."""
    case = case_or_404(storage, case_id)
    rules = RuleContext()
    items = []
    for raw in body.claims:
        got = to_claim(case, raw)
        if isinstance(got, ClaimCheckItem):
            items.append(got)
        else:
            items.append(ClaimCheckItem(claim=got, result=check_claim(case, got, rules)))
    return ClaimCheckResponse(items=items)


def hypotheses_errors(case: Case, body: HypothesesUpdate) -> list[str]:
    errors: list[str] = []
    case_ids = set(case.index())
    hyp_ids = [h.id for h in body.hypotheses]
    if len(set(hyp_ids)) != len(hyp_ids):
        errors.append("ID версий повторяются")
    for h in body.hypotheses:
        if h.id in case_ids:
            errors.append(f"{h.id}: ID версии совпадает с записью дела")
        pred_ids = [p.id for p in h.predictions]
        if len(set(pred_ids)) != len(pred_ids):
            errors.append(f"{h.id}: ID предсказаний повторяются")
        for p in h.predictions:
            errors += [f"{h.id}/{p.id}: {e}" for e in claim_ref_errors(case, p.claim)]
            errors += [f"{h.id}/{p.id}: ссылка на неизвестный материал {c}" for c in p.citations if c not in case_ids]
    check_ids = [c.id for c in body.checks]
    if len(set(check_ids)) != len(check_ids):
        errors.append("ID проверок повторяются")
    for c in body.checks:
        errors += [f"{c.id}: неизвестная версия {h}" for h in c.outcomes if h not in hyp_ids]
    return errors


@router.put("/hypotheses", response_model=HypothesesUpdate, response_model_by_alias=True)
def put_hypotheses(case_id: str, body: HypothesesUpdate, storage: Storage = Depends(get_storage)) -> HypothesesUpdate:
    """Сохранить версии, которые принял эксперт (в том числе отредактированные черновики ИИ)."""
    case = case_or_404(storage, case_id)
    errors = hypotheses_errors(case, body)
    if errors:
        raise unprocessable(errors)
    with storage.edit_state(case_id) as state:
        state.hypotheses = body.hypotheses
        state.checks = body.checks
    storage.log_event(case_id, "hypotheses_saved", hypotheses=[h.id for h in body.hypotheses],
                      checks=[c.id for c in body.checks])
    return body


@router.get("/ach", response_model=AchMatrix, response_model_by_alias=True)
def get_ach(case_id: str, storage: Storage = Depends(get_storage)) -> AchMatrix:
    case = case_or_404(storage, case_id)
    state = storage.load_state(case_id)
    return build_matrix(case, state.hypotheses, RuleContext())


@router.get("/physics", response_model=PhysicsReport, response_model_by_alias=True)
def get_physics(case_id: str, storage: Storage = Depends(get_storage)) -> PhysicsReport:
    """Физика события каждой принятой версии: механизм, фазы, скорости и проверки правдоподобия."""
    case = case_or_404(storage, case_id)
    state = storage.load_state(case_id)
    return build_report(case, state.hypotheses)


def version_reviews(case: Case, hypotheses: list[Hypothesis]) -> list[VersionReview]:
    """Вывод алгоритма по каждой версии: матрица ACH и физика события вместе. Без модели, детерминированно."""
    return server_reviews(hypotheses, build_matrix(case, hypotheses, RuleContext()), build_report(case, hypotheses),
                          Names(case).claim)


@router.get("/reviews", response_model=list[VersionReview], response_model_by_alias=True)
def get_reviews(case_id: str, storage: Storage = Depends(get_storage)) -> list[VersionReview]:
    """Сверка каждой принятой версии с уликами — только алгоритм. Мнение ИИ — POST detective/review."""
    case = case_or_404(storage, case_id)
    return version_reviews(case, storage.load_state(case_id).hypotheses)


@router.get("/next-checks", response_model=list[RankedCheck], response_model_by_alias=True)
def get_next_checks(case_id: str, storage: Storage = Depends(get_storage)) -> list[RankedCheck]:
    case_or_404(storage, case_id)
    state = storage.load_state(case_id)
    return rank_checks(state.hypotheses, state.checks)
