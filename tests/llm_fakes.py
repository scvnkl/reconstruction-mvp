"""Поддельный транспорт модели и настройки во временном каталоге для тестов слоя ИИ.

Импорт в тестах: `from llm_fakes import ScriptedTransport, make_runtime, make_settings`
(каталог tests/ не пакет: так же импортируются помощники в тестах задания 04).
"""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from backend.agents.llm import LlmClient, LlmRequest
from backend.agents.runner import Runtime
from backend.config import Settings

ROOT = Path(__file__).resolve().parent.parent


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
