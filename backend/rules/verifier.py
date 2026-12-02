"""Проверка утверждений 9 видов. Задание 04. Правила — таблица в PROJECT.md."""
from __future__ import annotations

from dataclasses import dataclass, field

from contracts import BpaResult, Case, ChemMatch, DripResult, Result
from contracts.models import Claim


@dataclass
class RuleContext:
    """Готовые результаты алгоритмов, чтобы не считать их на каждое утверждение.

    Заполняет вызывающий код (API или матрица ACH). Если нужного результата нет, проверка
    вычисляет его сама через backend.experts или возвращает unknown.
    """

    bpa: dict[str, BpaResult] = field(default_factory=dict)  # patternId → результат
    drips: dict[str, DripResult] = field(default_factory=dict)  # patternId → результат
    chem: dict[str, ChemMatch] = field(default_factory=dict)  # sampleId → результат


def check_claim(case: Case, claim: Claim, ctx: RuleContext | None = None) -> Result:
    """Статус утверждения по материалам дела: supported | contradicted | unknown | source_conflict |
    clearance_available, причина по-русски, sourceIds — материалы, определившие статус."""
    raise NotImplementedError("задание 04")
