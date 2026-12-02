"""Матрица конкурирующих версий (ACH). Задание 04."""
from __future__ import annotations

from contracts import AchMatrix, Case, Hypothesis
from backend.rules.verifier import RuleContext


def build_matrix(case: Case, hypotheses: list[Hypothesis], ctx: RuleContext | None = None) -> AchMatrix:
    """Ячейки C / I / ? по каждому предсказанию, счёт — сумма весов I, ранжирование по возрастанию.

    Эталон — cases/lab-305/fixtures/hypotheses.json → expected.ach и expected.ranking.
    """
    raise NotImplementedError("задание 04")
