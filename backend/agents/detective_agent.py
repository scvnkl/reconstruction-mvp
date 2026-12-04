"""Детектив: конкурирующие версии и проверки. Версии от ИИ — origin=ai, нити — status=proposed."""
from __future__ import annotations

from typing import Any

from pydantic import ValidationError

from backend.agents.guard import (
    check_competition, check_numbers, check_refs, collect_allowed, check_schema,
)
from backend.agents.prompts import load_prompt
from backend.agents.runner import Runtime, Verdict, run_guarded, thread_from_proposal
from backend.agents.schemas import DetectiveModelOutput, model_schema
from contracts import Case, Check, Hypothesis
from contracts.models import Prediction, claim_ref_errors
from contracts.timeutil import NeedsClarification, TimeOutOfScene, claim_from_draft


def _ids(case: Case) -> dict[str, list[dict[str, Any]]]:
    return {
        "objects": [{"id": o.id, "label": o.label, "kind": o.kind} for o in case.objects],
        "places": [{"id": p.id, "label": p.label} for p in case.places],
        "checkpoints": [{"id": c.id, "label": c.label} for c in case.checkpoints],
        "configs": [{"id": c.id, "label": c.label} for c in case.configs],
        "openings": [{"id": o.id, "label": o.label} for o in case.openings],
        "patterns": [{"id": p.id, "label": p.label, "kind": p.kind} for p in case.patterns],
        "samples": [{"id": s.id, "label": s.label} for s in case.samples],
    }


def propose_hypotheses(case: Case, context: dict[str, Any], rt: Runtime | None = None) -> dict[str, Any]:
    """{hypotheses, checks, proposedThreads, llmStatus, llm, guard}.

    Не меньше трёх версий, хотя бы одна не crime, у каждой не меньше двух предсказаний. Идентификаторы версий
    (H1…), предсказаний (H1p1) и проверок (K1…) назначает сервер, время в предсказаниях переводит сервер.
    В `context` всегда должны входить все противоречия и результаты экспертов (context.build_context).
    LlmUnavailable — модель выключена или недоступна. Если страж отклонил всё — пустые списки и llmStatus=fallback.
    """
    rt = rt or Runtime.default()
    payload = {"task": "propose_hypotheses", "ids": _ids(case), "context": context}
    allowed = collect_allowed(payload, case)
    existing = {t.id for t in case.board.threads}

    def validate(data: dict[str, Any]) -> Verdict[dict[str, Any]]:
        out, schema_errors = check_schema(DetectiveModelOutput, data)
        if out is None:
            return Verdict(None, schema_errors)
        assert isinstance(out, DetectiveModelOutput)
        errors: list[str] = []
        id_map: dict[str, str] = {}
        hypotheses: list[Hypothesis] = []
        counts: list[int] = []
        for n, mh in enumerate(out.hypotheses, 1):
            hid = f"H{n}"
            where = f"версия {n}"
            if mh.id in id_map:
                errors.append(f"{where}: id «{mh.id}» повторяется")
            id_map[mh.id] = hid
            errors += check_numbers(mh.title, allowed, f"{where}, название")
            predictions: list[Prediction] = []
            for j, mp in enumerate(mh.predictions, 1):
                pw = f"{where}, предсказание {j}"
                e = [f"{pw}: ссылка на несуществующий ID — {x}" for x in claim_ref_errors(case, mp.claim)]
                e += check_refs(case, mp.citations, pw)
                if mp.rationale:
                    e += check_numbers(mp.rationale, allowed, pw)
                claim = None
                if not e:
                    try:
                        claim = claim_from_draft(case, mp.claim)
                    except NeedsClarification as ex:
                        e.append(f"{pw}: не названо время ({', '.join(ex.fields)}): версия должна предсказывать конкретный момент или интервал")
                    except TimeOutOfScene as ex:
                        e.append(f"{pw}: {ex}")
                    except (ValidationError, ValueError) as ex:
                        e.append(f"{pw}: {str(ex).splitlines()[0]}")
                if e or claim is None:
                    errors += e
                    continue
                predictions.append(Prediction(id=f"{hid}p{len(predictions) + 1}", claim=claim, expect=mp.expect,
                                              rationale=mp.rationale, citations=mp.citations))
            counts.append(len(predictions))
            hypotheses.append(Hypothesis(id=hid, title=mh.title, category=mh.category, origin="ai", predictions=predictions,
                                         mechanism=mh.mechanism))

        errors += check_competition([h.category for h in hypotheses], counts)

        checks: list[Check] = []
        for k, mc in enumerate(out.checks, 1):
            where = f"проверка {k}"
            bad = [o for o in mc.outcomes if o.hypothesisId not in id_map or not 0 <= o.optionIndex < len(mc.options)]
            if len(mc.options) < 2:
                errors.append(f"{where}: нужно не меньше двух вариантов исхода")
                continue
            if bad:
                errors.append(f"{where}: исход ссылается на неизвестную версию или вариант ({bad[0].hypothesisId}, {bad[0].optionIndex})")
                continue
            errors += check_numbers(mc.label, allowed, where)
            outcomes = {h.id: None for h in hypotheses}
            for o in mc.outcomes:
                outcomes[id_map[o.hypothesisId]] = o.optionIndex
            checks.append(Check(id=f"K{len(checks) + 1}", label=mc.label, options=mc.options, outcomes=outcomes))

        threads = []
        for i, tp in enumerate(out.proposedThreads, 1):
            e = check_refs(case, [tp.from_, tp.to], f"нить {i}")
            if tp.kind == "same_entity":
                e.append(f"нить {i}: same_entity устанавливает только человек")
            if tp.note:
                e += check_numbers(tp.note, allowed, f"нить {i}")
            if e:
                errors += e
                continue
            thread = thread_from_proposal(tp, existing)
            existing.add(thread.id)
            threads.append(thread)

        packed = {"hypotheses": hypotheses, "checks": checks, "proposedThreads": threads}
        if not errors:
            return Verdict(packed)
        competition_ok = not check_competition([h.category for h in hypotheses], counts)
        return Verdict(None, errors, salvage=packed if competition_ok else None)

    outcome = run_guarded(rt, case.id, "detective", load_prompt("detective"), model_schema(DetectiveModelOutput), payload, validate)
    if outcome.value is None:
        return {"hypotheses": [], "checks": [], "proposedThreads": [], "llmStatus": "fallback", "llm": outcome.llm, "guard": outcome.guard}
    return {**outcome.value, "llmStatus": "ok", "llm": outcome.llm, "guard": outcome.guard}
