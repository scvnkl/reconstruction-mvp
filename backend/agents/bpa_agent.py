"""Толкование расчёта брызг. Задание 05."""
from __future__ import annotations

from typing import Any

from contracts import BpaResult, Case, ExpertResponse


def explain_bpa(case: Case, bpa_result: BpaResult, context: dict[str, Any]) -> ExpertResponse:
    """computed = bpa_result как есть; findings — только через страж. Без модели — llmStatus off/unavailable."""
    raise NotImplementedError("задание 05")
