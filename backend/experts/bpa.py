"""Эксперт по следам крови. Задание 02. Числа обязаны совпадать с tools/bpa_reference.py."""
from __future__ import annotations

from contracts import BpaResult, Case, DripResult


def solve_origin(case: Case, pattern_id: str, samples: int = 2000, seed: int = 0) -> BpaResult:
    """Область происхождения брызг узора `impact`.

    Берёт только пятна с reviewed=True. Углы α = arcsin(W/L), обратные прямые, точка наименьших
    квадратов и интервал 5–95 % методом Монте-Карло (samples, seed). Меньше трёх пятен →
    ValueError с понятным текстом; плохая обусловленность — предупреждение в warnings.
    """
    raise NotImplementedError("задание 02")


def drip_direction(case: Case, pattern_id: str) -> DripResult:
    """Среднее направление хвостов капель узора `drip_trail` в плоскости XZ и длина результирующей R."""
    raise NotImplementedError("задание 02")
