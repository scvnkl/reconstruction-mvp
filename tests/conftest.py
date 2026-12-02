"""Общие подставки для тестов слоя ИИ: поддельный транспорт модели и настройки во временном каталоге."""
from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any

import pytest

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "tools"))

from backend.agents.llm import LlmClient, LlmRequest  # noqa: E402
from backend.agents.runner import Runtime  # noqa: E402
from backend.config import Settings  # noqa: E402
from contracts import BpaResult, ChemMatch, PresumptiveResult, load_case  # noqa: E402


class ScriptedTransport:
    """Отвечает по очереди заранее заданными ответами; запоминает запросы. Строка отдаётся как есть, остальное — как JSON."""

    def __init__(self, *replies: Any):
        self.replies = list(replies)
        self.requests: list[LlmRequest] = []

    def __call__(self, req: LlmRequest) -> str:
        self.requests.append(req)
        if not self.replies:
            raise AssertionError("транспорт вызван больше раз, чем заготовлено ответов")
        reply = self.replies.pop(0)
        return reply if isinstance(reply, str) else json.dumps(reply, ensure_ascii=False)


def make_settings(tmp_path: Path, mode: str = "live", provider: str = "ollama") -> Settings:
    return Settings(
        llm_provider=provider, llm_base_url="http://llm.test", llm_model="test-model", llm_mode=mode,
        llm_timeout_s=5.0, cases_dir=ROOT / "cases", var_dir=tmp_path / "var", web_dist=ROOT / "web" / "dist",
    )


def make_runtime(tmp_path: Path, *replies: Any, mode: str = "live") -> tuple[Runtime, ScriptedTransport]:
    transport = ScriptedTransport(*replies)
    settings = make_settings(tmp_path, mode)
    return Runtime(LlmClient(settings, transport), settings.var_dir), transport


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
