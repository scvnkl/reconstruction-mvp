"""Химик. Задание 03: поиск по библиотеке спектров и база правил предварительных проб."""
from __future__ import annotations

from contracts import Case, ChemMatch, PresumptiveResult
from contracts.models import PresumptiveTest


def match_spectrum(case: Case, sample_id: str) -> ChemMatch:
    """Топ-3 вещества библиотеки по косинусному сходству спектра ГХ-МС образца.

    Пороги: ≥ 0,85 — match, 0,5–0,85 — possible, < 0,5 — not_detected. Нет спектра → hits пустой.
    """
    raise NotImplementedError("задание 03")


def presumptive(case: Case, sample_id: str, test: PresumptiveTest) -> PresumptiveResult:
    """Сводка предварительной пробы: результат по проверенным записям, смысл, ложноположительные причины,
    чем подтверждать. Разные результаты одной пробы → result = conflict."""
    raise NotImplementedError("задание 03")
