"""Толкование химии. Задание 05."""
from __future__ import annotations

from typing import Any

from contracts import Case, ChemMatch, ExpertResponse, PresumptiveResult


def explain_chem(
    case: Case, match: ChemMatch | None, presumptive: list[PresumptiveResult], context: dict[str, Any]
) -> ExpertResponse:
    """Что результат значит и чего он не доказывает. Без имён людей и выводов о виновности."""
    raise NotImplementedError("задание 05")
