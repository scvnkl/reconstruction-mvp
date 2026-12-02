"""Разбор показаний на утверждения. Задание 05."""
from __future__ import annotations

from contracts import Case, Draft


def parse_statement(case: Case, statement_id: str) -> Draft:
    """Черновик утверждений: время строками «ЧЧ:ММ», неназванный конец интервала — None.

    Ничего не записывает в дело. Ответ модели проходит страж (цитаты дословные, оговорки → unresolved).
    При LLM_MODE=off или недоступной модели — llm.LlmUnavailable.
    """
    raise NotImplementedError("задание 05")
