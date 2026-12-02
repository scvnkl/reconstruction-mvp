"""«Что проверить дальше». Задание 04."""
from __future__ import annotations

from contracts import Check, Hypothesis, RankedCheck


def rank_checks(hypotheses: list[Hypothesis], checks: list[Check]) -> list[RankedCheck]:
    """Диагностичность — число пар версий с разными предсказанными исходами (None не различает).

    Эталон — cases/lab-305/fixtures/hypotheses.json → expected.checksOrder.
    """
    raise NotImplementedError("задание 04")
