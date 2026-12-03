"""Прогрев кэша и проверка перед показом: сценарий детерминирован, поэтому прогретые ответы находятся в режиме cache."""
from __future__ import annotations

import json
import sys
from pathlib import Path

import pytest

from backend.agents import llm as llm_mod
from backend.agents.llm import LlmRequest

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "tools"))

import demo_check  # noqa: E402
import demo_scenario  # noqa: E402
import warm_cache  # noqa: E402


@pytest.fixture
def env(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> Path:
    var = tmp_path / "var"
    for name, value in {"LLM_PROVIDER": "ollama", "LLM_BASE_URL": "http://llm.test", "LLM_MODEL": "test-model",
                        "LLM_MODE": "live", "LLM_API_KEY": "", "NIT_VAR_DIR": str(var)}.items():
        monkeypatch.setenv(name, value)
    for role in ("BPA", "CHEM", "PARSE", "DETECTIVE"):
        for n in ("PROVIDER", "BASE_URL", "MODEL", "TIMEOUT_S", "API_KEY"):
            monkeypatch.setenv(f"LLM_{role}_{n}", "")
    return var


def test_warm_then_replay_from_cache(env: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    calls: list[LlmRequest] = []

    def fake(req: LlmRequest) -> str:  # пустой объект: страж отклонит, но ответ модели всё равно попадёт в кэш
        calls.append(req)
        return json.dumps({})

    monkeypatch.setattr(llm_mod, "http_transport", fake)
    from dataclasses import replace

    from backend.config import Settings

    warmed = demo_scenario.run_steps(replace(Settings.from_env(), var_dir=env / "warm-ref"), "lab-305")
    calls.clear()
    # Детективу пустого ответа мало (нужно ≥ 3 версий): страж его отклонит, и прогрев честно не «зелёный».
    assert warm_cache.main(["--var", str(env)]) == 1
    assert {r.model for r in calls} == {"test-model"} and len(calls) >= 8
    cached = list((env / "cache" / "llm").glob("*.json"))
    assert len(cached) == len(calls)
    assert not (env / "lab-305" / "state.json").exists(), "прогрев не трогает состояние дела показа"

    def boom(req: LlmRequest) -> str:
        raise AssertionError("в режиме cache модель не вызывается")

    monkeypatch.setattr(llm_mod, "http_transport", boom)
    rows = demo_scenario.run_steps(replace(Settings.from_env(), llm_mode="cache", var_dir=env / "replay"), "lab-305")
    assert [r.llm_status for r in rows if r.step.role] == ["unavailable"] * 8, "в пустом var/replay кэша нет"
    demo_scenario.copy_cache(env, env / "replay2")
    rows = demo_scenario.run_steps(replace(Settings.from_env(), llm_mode="cache", var_dir=env / "replay2"), "lab-305")
    assert [r.llm_status for r in rows] == [r.llm_status for r in warmed], "из кэша — те же ответы, что при прогреве"
    assert all(r.http < 400 for r in rows)


def test_demo_check_reports_missing_cache_as_failure(env: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]) -> None:
    monkeypatch.setattr(llm_mod.LlmClient, "available", lambda self, timeout_s=2.0: False)
    demo_check.marks.clear()
    code = demo_check.main(["--mode", "cache", "--port", "1"])
    out = capsys.readouterr().out
    assert code == 1
    assert "кэш ответов ИИ: найдено 0 из 8" in out and "не нужна" in out
    assert "дело lab-305: файл проверен" in out


def test_demo_check_off_mode_needs_no_model(env: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]) -> None:
    demo_check.marks.clear()
    code = demo_check.main(["--mode", "off", "--port", "1"])
    out = capsys.readouterr().out
    assert "ИИ выключен" in out
    assert "найдено 0 из 8" in out and " ✗  кэш" not in out  # без ИИ пустой кэш — оговорка, не поломка
    assert code == (1 if " ✗ " in out else 0)
