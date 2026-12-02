"""Общий путь толкования для экспертов по крови и химии: алгоритм → модель → страж → ответ."""
from __future__ import annotations

from typing import Any

from backend.agents.guard import AllowedNumbers, Role, collect_allowed, guard_expert
from backend.agents.llm import LlmUnavailable
from backend.agents.prompts import load_prompt
from backend.agents.runner import Outcome, Runtime, Verdict, run_guarded
from backend.agents.schemas import ExpertModelOutput, model_schema
from contracts import Case, ExpertResponse, Finding


def explain(
    case: Case, expert: Role, prompt_name: str, payload: dict[str, Any], computed: dict[str, Any],
    base_limitations: list[str], computed_ids: set[str], rt: Runtime | None,
) -> ExpertResponse:
    """Ответ эксперта. Числа алгоритма (`computed`) возвращаются всегда; толкование ИИ — только если страж его принял.

    llmStatus: ok — толкование принято (возможно, урезано стражем); off — ручной режим; unavailable — модель
    не ответила или в режиме cache нет ответа; fallback — страж отклонил всё, остались только числа.
    """
    rt = rt or Runtime.default()
    prompt = load_prompt(prompt_name)
    schema = model_schema(ExpertModelOutput)
    allowed: AllowedNumbers = collect_allowed(payload, case)

    def validate(data: dict[str, Any]) -> Verdict[tuple[list[Finding], list[str], list]]:
        result, schema_errors = guard_expert(case, data, expert, allowed, computed_ids)
        if result is None:
            return Verdict(None, schema_errors)
        packed = (result.findings, result.limitations, result.threads)
        if result.errors:
            return Verdict(None, result.errors, salvage=packed if result.findings else None, notes=result.notes)
        return Verdict(packed, [], notes=result.notes)

    try:
        outcome: Outcome = run_guarded(rt, case.id, expert, prompt, schema, payload, validate)
    except LlmUnavailable as e:
        return ExpertResponse(expert=expert, computed=computed, limitations=list(base_limitations),
                              llmStatus="off" if e.kind == "off" else "unavailable")

    if outcome.value is None:
        return ExpertResponse(expert=expert, computed=computed, limitations=list(base_limitations),
                              llmStatus="fallback", llm=outcome.llm, guard=outcome.guard)
    findings, limitations, threads = outcome.value
    merged = list(dict.fromkeys([*base_limitations, *limitations]))
    return ExpertResponse(expert=expert, computed=computed, findings=findings, limitations=merged,
                          proposedThreads=threads, llmStatus="ok", llm=outcome.llm, guard=outcome.guard)
