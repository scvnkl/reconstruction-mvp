"""Детектив: конкурирующие версии и проверки. Задание 05."""
from __future__ import annotations

from typing import Any

from contracts import Case


def propose_hypotheses(case: Case, context: dict[str, Any]) -> dict[str, Any]:
    """{hypotheses: list[Hypothesis], checks: list[Check], proposedThreads: list[ThreadProposal]}.

    Не меньше трёх версий, хотя бы одна не crime, у каждой ≥ 2 предсказаний. origin = "ai",
    нити — status = "proposed". В контекст всегда входят все противоречия и результаты экспертов.
    """
    raise NotImplementedError("задание 05")
