"""Разбор показаний на утверждения. Ничего не записывает в дело: черновик подтверждает человек."""
from __future__ import annotations

from typing import Any

from backend.agents.guard import guard_draft, uncovered_sentences
from backend.agents.prompts import load_prompt
from backend.agents.runner import Runtime, Verdict, run_guarded
from backend.agents.schemas import ParserModelOutput, model_schema
from contracts import Case, Draft
from contracts.models import Unresolved


FALLBACK_REASON = "модель не дала проверенного разбора: разберите вручную"


def is_fallback(draft: Draft) -> bool:
    """Черновик-заглушка: страж дважды отклонил разбор, весь текст ушёл в unresolved."""
    return not draft.claims and bool(draft.unresolved) and all(u.reason == FALLBACK_REASON for u in draft.unresolved)


def id_directory(case: Case) -> dict[str, list[dict[str, Any]]]:
    """Справочник ID, которыми модель может пользоваться."""
    return {
        "objects": [{"id": o.id, "label": o.label, "kind": o.kind} for o in case.objects],
        "places": [{"id": p.id, "label": p.label} for p in case.places],
        "checkpoints": [{"id": c.id, "label": c.label} for c in case.checkpoints],
    }


def parse_text(case: Case, speaker_id: str, text: str, statement_id: str | None = None, rt: Runtime | None = None) -> Draft:
    """Черновик утверждений для произвольного текста (нужен и для оценки M4).

    Время — строками «ЧЧ:ММ», неназванный конец интервала — None («нужно уточнить»). Сервер переводит в секунды
    через contracts.claim_from_draft. LlmUnavailable — при LLM_MODE=off, недоступной модели или промахе кэша.
    Если страж отклонил разбор дважды — безопасный черновик: ни одного утверждения, весь текст в unresolved.
    """
    rt = rt or Runtime.default()
    speaker = case.get("objects", speaker_id)
    payload = {
        "task": "parse_statement",
        "speaker": {"id": speaker_id, "label": speaker.label if speaker else speaker_id},
        "text": text,
        "ids": id_directory(case),
    }

    def validate(data: dict[str, Any]) -> Verdict[Draft]:
        result, schema_errors = guard_draft(case, statement_id, text, data)
        if result is None:
            return Verdict(None, schema_errors)
        if result.errors:
            return Verdict(None, result.errors, salvage=result.draft, notes=result.moved)
        return Verdict(result.draft, [], notes=result.moved)

    outcome = run_guarded(rt, case.id, "parser", load_prompt("parse"), model_schema(ParserModelOutput), payload, validate)
    if outcome.value is not None:
        return outcome.value
    unresolved = [Unresolved(quote=s, reason=FALLBACK_REASON)
                  for s in uncovered_sentences(text, [])]
    return Draft(statementId=statement_id, claims=[], unresolved=unresolved)


def parse_statement(case: Case, statement_id: str, rt: Runtime | None = None) -> Draft:
    """Черновик утверждений для показания дела."""
    st = case.get("statements", statement_id)
    if st is None:
        raise KeyError(f"показание {statement_id!r} не найдено в деле {case.id}")
    return parse_text(case, st.speakerId, st.text, statement_id, rt)
