"""Общие фикстуры: дело lab-305 и настоящие результаты алгоритмов для тестов слоя ИИ."""
from __future__ import annotations

import json
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "tools"))

from contracts import BpaResult, ChemMatch, PresumptiveResult, load_case  # noqa: E402


@pytest.fixture
def lab():
    return load_case(ROOT / "cases" / "lab-305" / "case.json")


@pytest.fixture
def bpa_result(lab) -> BpaResult:
    """Настоящий результат эталонного расчёта по делу lab-305 (не выдуманные числа)."""
    import bpa_reference as ref

    case = json.loads((ROOT / "cases/lab-305/case.json").read_text(encoding="utf-8"))
    surfaces = {s["id"]: s for s in case["surfaces"]}
    stains = [s for s in case["stains"] if s["patternId"] == "pat_wall_impact" and s.get("reviewed")]
    raw = ref.solve_origin(stains, surfaces, 2000, 0)
    return BpaResult.model_validate({"patternId": "pat_wall_impact", **raw})


@pytest.fixture
def chem_match() -> ChemMatch:
    return ChemMatch.model_validate({
        "sampleId": "smp_mug", "labResultId": "lr_mug_gcms", "libraryNote": "Учебная библиотека спектров",
        "hits": [
            {"substanceId": "diphenhydramine", "name": "дифенгидрамин", "score": 0.93, "verdict": "match"},
            {"substanceId": "caffeine", "name": "кофеин", "score": 0.61, "verdict": "possible"},
            {"substanceId": "lidocaine", "name": "лидокаин", "score": 0.22, "verdict": "not_detected"},
        ],
    })


@pytest.fixture
def km_result() -> PresumptiveResult:
    return PresumptiveResult.model_validate({
        "sampleId": "smp_stand", "test": "kastle_meyer", "result": "positive", "labResultIds": ["lr_stand_km"],
        "meaning": "Предварительная проба на кровь положительна.",
        "falsePositives": ["сильные окислители", "растительные пероксидазы"],
        "confirmWith": ["подтверждающая проба на кровь"],
    })
