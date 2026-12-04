"""Живая проверка ролей (tools/llm_ping.py) на поддельном транспорте: успех, отказ, повтор одной модели, ключ не печатается."""
from __future__ import annotations

import json
import sys
from dataclasses import replace
from pathlib import Path

import pytest

from backend.agents.llm import LlmRequest, LlmUnavailable
from backend.config import RoleLlm
from llm_fakes import make_settings

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools"))
import llm_ping  # noqa: E402

KEY = "sk-test-not-a-real-key-0000"
GENAPI = "https://proxy.gen-api.ru/v1"


def settings(tmp_path: Path):
    shared = RoleLlm("openai_compat", GENAPI, "model-a", 60.0, KEY)
    return replace(make_settings(tmp_path), llm_roles={
        "bpa": shared, "chem": shared,
        "parse": RoleLlm("off", "", "", 60.0),
        "detective": RoleLlm("openai_compat", GENAPI, "qwen-3-8-max", 240.0, KEY),
    })


def test_ping_checks_each_distinct_model_once(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    sent: list[LlmRequest] = []

    def transport(req: LlmRequest) -> str:
        sent.append(req)
        return json.dumps({"ok": True, "echo": "нить"})

    assert llm_ping.main([], transport, settings(tmp_path)) == 0
    assert [r.model for r in sent] == ["model-a", "qwen-3-8-max"]          # химик — та же модель, что у эксперта по крови
    assert sent[0].schema["required"] == ["ok", "echo"] and sent[1].timeout_s == 240.0
    out = capsys.readouterr().out
    assert "Отвечают: 4 из 4" in out and "выключена" in out and KEY not in out


def test_ping_fails_on_refusal_or_wrong_answer(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    def transport(req: LlmRequest) -> str:
        if req.model == "qwen-3-8-max":
            raise LlmUnavailable("сервер модели вернул 401: ключ не принят")
        return json.dumps({"ok": True, "echo": "другое"})

    assert llm_ping.main(["--role", "detective", "--role", "bpa"], transport, settings(tmp_path)) == 1
    out = capsys.readouterr().out
    assert "401" in out and "не по заданию" in out and "Отвечают: 0 из 2" in out and KEY not in out
