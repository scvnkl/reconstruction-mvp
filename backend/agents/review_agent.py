"""Детектив, этап Б: сверка версии криминалиста с уликами. Версия и улики приходят модели раздельно.

Этап А (detective_agent) строит версии только из улик: версий криминалиста он не видит. Здесь модель получает
три независимых блока — `version` (что предполагает криминалист, его слова — не факт), `evidence` (тот же
контекст улик, что на этапе А) и `server` (вывод алгоритма: матрица ACH и физика события) — и должна прямо
сказать, если криминалист не прав. Страж не даёт ей смягчить вывод алгоритма: если алгоритм нашёл расхождение
с уликами, «согласуется» и «не хватает данных» отклоняются. Ничего не сохраняется: это мнение для эксперта.
"""
from __future__ import annotations

from typing import Any, Callable

from backend.agents.detective_agent import _ids
from backend.agents.guard import check_blame, check_numbers, check_refs, check_schema, collect_allowed
from backend.agents.prompts import load_prompt
from backend.agents.runner import Runtime, Verdict, run_guarded
from backend.agents.schemas import ModelPoint, ReviewModelOutput, model_schema
from contracts import Case, Hypothesis
from contracts.models import Claim, ReviewPoint, ReviewSide

# Какие вердикты ИИ допустимы при данном выводе алгоритма: смягчать нельзя, быть строже — можно.
ALLOWED_VERDICTS: dict[str, tuple[str, ...]] = {
    "inconsistent": ("inconsistent",),
    "gaps": ("gaps", "inconsistent"),
    "consistent": ("consistent", "gaps", "inconsistent"),
}
VERDICT_WORD = {"consistent": "согласуется", "inconsistent": "не согласуется", "gaps": "не хватает данных"}


def version_block(h: Hypothesis, describe: Callable[[Claim], str]) -> dict[str, Any]:
    """Версия словами криминалиста: название, механизм (если назван), рассказ и предсказания текстом."""
    return {
        "id": h.id, "title": h.title, "category": h.category, "mechanism": h.mechanism, "narrative": h.narrative,
        "predictions": [{"id": p.id, "claim": describe(p.claim), "expect": p.expect} for p in h.predictions],
    }


def review_version(case: Case, h: Hypothesis, server: ReviewSide, evidence: dict[str, Any],
                   describe: Callable[[Claim], str], rt: Runtime | None = None) -> dict[str, Any]:
    """{ai: ReviewSide | None, llmStatus, llm, guard}. LlmUnavailable — модель выключена или недоступна."""
    rt = rt or Runtime.default()
    payload = {
        "task": "review_version", "ids": _ids(case), "version": version_block(h, describe), "evidence": evidence,
        "server": server.model_dump(mode="json", by_alias=True),
    }
    allowed = collect_allowed(payload, case)
    compatible = {m for f in evidence.get("physics", []) for m in f.get("compatible", [])}

    def points(items: list[ModelPoint], where: str, need_source: bool) -> tuple[list[ReviewPoint], list[str]]:
        kept, errors = [], []
        for i, p in enumerate(items, 1):
            w = f"{where} {i}"
            e = check_refs(case, p.citations, w) + check_numbers(p.text, allowed, w) + check_blame(p.text, w)
            if need_source and not p.citations:
                e.append(f"{w}: расхождение с уликами без ссылки на материал — укажите ID в citations")
            if e:
                errors += e
            else:
                kept.append(ReviewPoint(text=p.text, sourceIds=p.citations))
        return kept, errors

    def validate(data: dict[str, Any]) -> Verdict[ReviewSide]:
        out, schema_errors = check_schema(ReviewModelOutput, data)
        if out is None:
            return Verdict(None, schema_errors)
        assert isinstance(out, ReviewModelOutput)
        fatal: list[str] = []
        if out.verdict not in ALLOWED_VERDICTS[server.verdict]:
            fatal.append(
                f"вердикт «{out.verdict}» мягче вывода алгоритма: алгоритм нашёл расхождения версии с уликами "
                f"({VERDICT_WORD[server.verdict]}); допустимо: {', '.join(ALLOWED_VERDICTS[server.verdict])}")
        if out.mechanism and compatible and out.mechanism not in compatible:
            fatal.append(f"механизм «{out.mechanism}» не даёт той высоты головы, что по брызгам; по уликам возможны: "
                         f"{', '.join(sorted(compatible))}")
        wrong, e_wrong = points(out.wrong, "расхождение", True)
        good, e_good = points(out.supported, "подтверждение", False)
        errors = e_wrong + e_good
        errors += check_numbers(out.summary, allowed, "итог") + check_blame(out.summary, "итог")
        missing = []
        for i, m in enumerate(out.missing, 1):
            e = check_numbers(m, allowed, f"пробел {i}") + check_blame(m, f"пробел {i}")
            errors += e
            if not e:
                missing.append(m)
        if out.verdict == "inconsistent" and not out.wrong:
            fatal.append("вердикт «inconsistent» без единого расхождения: назовите, где версия расходится с уликами")
        if out.verdict == "consistent" and out.wrong:
            fatal.append("вердикт «consistent», а в wrong есть расхождения: так не бывает")
        side = ReviewSide(verdict=out.verdict, summary=out.summary, wrong=wrong, supported=good, missing=missing,
                          mechanism=out.mechanism)
        if not fatal and not errors:
            return Verdict(side)
        # остаток безопасен, только если вердикт честный и после чистки ему ещё есть на что опереться
        salvage = None
        if not fatal and not (out.verdict == "inconsistent" and not wrong) and not check_numbers(out.summary, allowed) \
                and not check_blame(out.summary):
            salvage = side
        return Verdict(None, fatal + errors, salvage=salvage)

    outcome = run_guarded(rt, case.id, "review", load_prompt("review"), model_schema(ReviewModelOutput), payload, validate)
    status = "ok" if outcome.value is not None else "fallback"
    return {"ai": outcome.value, "llmStatus": status, "llm": outcome.llm, "guard": outcome.guard}
