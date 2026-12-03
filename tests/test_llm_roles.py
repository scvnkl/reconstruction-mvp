"""Одна модель — одна роль: настройки LLM_<РОЛЬ>_*, выбор клиента по агенту, ключ облачного API.

Ключ в тестах — заведомо поддельная строка. Проверяем, что он уходит только в заголовок Authorization
и не попадает ни в журнал запусков, ни в кэш, ни в repr настроек, ни в /api/health, ни в текст ошибки.
"""
from __future__ import annotations

import json
from dataclasses import replace
from pathlib import Path
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient

from backend.agents import llm as llm_mod
from backend.agents.llm import LlmClient, LlmRequest, LlmUnavailable, http_transport
from backend.agents.prompts import Prompt
from backend.agents.runner import Runtime, Verdict, run_guarded
from backend.app import create_app
from backend.config import RoleLlm, Settings
from llm_fakes import ScriptedTransport, make_settings

FAKE_KEY = "sk-test-not-a-real-key-0000"
CLOUD = "https://dashscope-intl.aliyuncs.com/compatible-mode/v1"

@pytest.fixture
def clean_env(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> pytest.MonkeyPatch:
    # .env разработчика не должен влиять на тест: _load_dotenv не перезаписывает уже заданные переменные,
    # поэтому задаём все явно (пустая строка — «не задано»).
    monkeypatch.setenv("LLM_PROVIDER", "ollama")
    monkeypatch.setenv("LLM_BASE_URL", "http://localhost:11434")
    monkeypatch.setenv("LLM_MODEL", "qwen3:8b")
    monkeypatch.setenv("LLM_MODE", "live")
    monkeypatch.setenv("LLM_API_KEY", "")
    for r in ("BPA", "CHEM", "PARSE", "DETECTIVE"):
        for n in ("PROVIDER", "BASE_URL", "MODEL", "TIMEOUT_S", "API_KEY"):
            monkeypatch.setenv(f"LLM_{r}_{n}", "")
    monkeypatch.setenv("NIT_VAR_DIR", str(tmp_path / "var"))
    return monkeypatch


def cloud_detective(tmp_path: Path) -> Settings:
    return replace(make_settings(tmp_path), llm_roles={
        "detective": RoleLlm(provider="openai_compat", base_url=CLOUD, model="qwen-max-test", timeout_s=90.0, api_key=FAKE_KEY),
    })


def test_roles_from_env_only_detective_is_cloud(clean_env: pytest.MonkeyPatch) -> None:
    clean_env.setenv("LLM_DETECTIVE_PROVIDER", "openai_compat")
    clean_env.setenv("LLM_DETECTIVE_BASE_URL", CLOUD)
    clean_env.setenv("LLM_DETECTIVE_MODEL", "qwen-max-test")
    clean_env.setenv("LLM_DETECTIVE_API_KEY", FAKE_KEY)
    s = Settings.from_env()
    assert set(s.llm_roles) == {"detective"}
    d = s.for_role("detective")
    assert (d.llm_provider, d.llm_base_url, d.llm_model, d.llm_api_key) == ("openai_compat", CLOUD, "qwen-max-test", FAKE_KEY)
    assert d.llm_timeout_s == s.llm_timeout_s  # не задан — общий
    for role in ("bpa", "chem", "parse"):
        r = s.for_role(role)
        assert (r.llm_provider, r.llm_model, r.llm_api_key) == ("ollama", "qwen3:8b", "")
    assert FAKE_KEY not in repr(s) and FAKE_KEY not in repr(d)


def test_role_provider_is_validated(clean_env: pytest.MonkeyPatch) -> None:
    clean_env.setenv("LLM_DETECTIVE_PROVIDER", "openai")
    with pytest.raises(ValueError, match="LLM_DETECTIVE_PROVIDER"):
        Settings.from_env()


def test_role_can_be_switched_off_alone(clean_env: pytest.MonkeyPatch) -> None:
    clean_env.setenv("LLM_PARSE_PROVIDER", "off")
    s = Settings.from_env()
    assert not s.for_role("parse").llm_enabled
    assert s.for_role("detective").llm_enabled


def _run(rt: Runtime, agent: str) -> Any:
    prompt = Prompt("t", "t-1", "Ответ — JSON по схеме {{schema}}")
    schema = {"type": "object", "properties": {"ok": {"type": "boolean"}}, "required": ["ok"]}
    return run_guarded(rt, "lab-305", agent, prompt, schema, {"q": 1}, lambda d: Verdict(d))


def test_each_agent_gets_its_own_model_and_key(tmp_path: Path) -> None:
    settings = cloud_detective(tmp_path)
    transport = ScriptedTransport({"ok": True}, {"ok": True}, {"ok": True}, {"ok": True})
    rt = Runtime(LlmClient(settings, transport), settings.var_dir)
    for agent in ("detective", "parser", "bpa", "chem"):
        out = _run(rt, agent)
        assert out.status == "accepted"
    det, parser, bpa, chem = transport.requests
    assert (det.provider, det.base_url, det.model, det.api_key, det.timeout_s) == ("openai_compat", CLOUD, "qwen-max-test", FAKE_KEY, 90.0)
    for req in (parser, bpa, chem):
        assert (req.provider, req.model, req.api_key) == ("ollama", "test-model", "")
    assert FAKE_KEY not in repr(det)


def test_key_never_lands_in_journal_or_cache(tmp_path: Path) -> None:
    settings = cloud_detective(tmp_path)
    rt = Runtime(LlmClient(settings, ScriptedTransport({"ok": True})), settings.var_dir)
    out = _run(rt, "detective")
    assert out.llm.model == "qwen-max-test"
    files = [p for p in settings.var_dir.rglob("*") if p.is_file()]
    assert files, "журнал и кэш должны появиться"
    for p in files:
        assert FAKE_KEY not in p.read_text(encoding="utf-8"), p
    runs = [json.loads(line) for line in (settings.var_dir / "lab-305" / "runs.jsonl").read_text(encoding="utf-8").splitlines()]
    assert runs[-1]["agent"] == "detective" and runs[-1]["model"] == "qwen-max-test"


class FakePost:
    """Подмена httpx.post: запоминает запросы, отвечает по очереди."""

    def __init__(self, *responses: httpx.Response):
        self.responses = list(responses)
        self.calls: list[dict[str, Any]] = []

    def __call__(self, url: str, json: dict[str, Any], headers: dict[str, str] | None = None, timeout: float = 0) -> httpx.Response:
        self.calls.append({"url": url, "json": json, "headers": headers or {}})
        r = self.responses.pop(0)
        r.request = httpx.Request("POST", url)
        return r


def _ok(content: str) -> httpx.Response:
    return httpx.Response(200, json={"choices": [{"message": {"content": content}}]})


def _req(base: str, key: str) -> LlmRequest:
    return LlmRequest("openai_compat", base, "qwen-max-test", "Ответ — JSON", "{}", {"type": "object"}, 5.0, api_key=key)


def test_openai_compat_sends_bearer_and_disables_thinking_on_dashscope(monkeypatch: pytest.MonkeyPatch) -> None:
    post = FakePost(_ok('{"ok": true}'))
    monkeypatch.setattr(llm_mod.httpx, "post", post)
    assert http_transport(_req(CLOUD, FAKE_KEY)) == '{"ok": true}'
    call = post.calls[0]
    assert call["url"] == f"{CLOUD}/chat/completions"
    assert call["headers"] == {"Authorization": f"Bearer {FAKE_KEY}"}
    assert call["json"]["enable_thinking"] is False
    assert call["json"]["temperature"] == 0 and call["json"]["response_format"]["type"] == "json_schema"
    assert FAKE_KEY not in json.dumps(call["json"])  # ключ только в заголовке


def test_local_openai_compat_sends_no_key_and_no_vendor_fields(monkeypatch: pytest.MonkeyPatch) -> None:
    post = FakePost(_ok("{}"))
    monkeypatch.setattr(llm_mod.httpx, "post", post)
    http_transport(_req("http://localhost:1234", ""))
    assert post.calls[0]["url"] == "http://localhost:1234/v1/chat/completions"
    assert post.calls[0]["headers"] == {}
    assert "enable_thinking" not in post.calls[0]["json"]


def test_falls_back_to_json_object_when_schema_mode_unsupported(monkeypatch: pytest.MonkeyPatch) -> None:
    bad = httpx.Response(400, json={"error": {"message": "response_format.json_schema is not supported"}})
    post = FakePost(bad, _ok('{"ok": true}'))
    monkeypatch.setattr(llm_mod.httpx, "post", post)
    assert http_transport(_req(CLOUD, FAKE_KEY)) == '{"ok": true}'
    assert [c["json"]["response_format"]["type"] for c in post.calls] == ["json_schema", "json_object"]


def test_rejected_key_is_unavailable_and_not_echoed(monkeypatch: pytest.MonkeyPatch) -> None:
    denied = httpx.Response(401, json={"error": {"code": "invalid_api_key", "message": "Incorrect API key provided."}})
    monkeypatch.setattr(llm_mod.httpx, "post", FakePost(denied))
    with pytest.raises(LlmUnavailable) as e:
        http_transport(_req(CLOUD, FAKE_KEY))
    assert e.value.kind == "unavailable" and "401" in str(e.value)
    assert FAKE_KEY not in str(e.value)


def test_health_lists_roles_without_key(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(LlmClient, "available", lambda self, timeout_s=2.0: self.settings.llm_api_key == FAKE_KEY)
    client = TestClient(create_app(cloud_detective(tmp_path)))
    r = client.get("/api/health")
    assert r.status_code == 200
    llm = r.json()["llm"]
    assert llm["model"] == "test-model" and llm["available"] is False
    assert llm["roles"] == {"detective": {"provider": "openai_compat", "model": "qwen-max-test", "available": True}}
    assert FAKE_KEY not in r.text


def test_schemas_keep_fields_named_like_schema_keywords() -> None:
    """Поле `title` у версии детектива не должно пропадать из схемы: иначе страж отклоняет любой ответ."""
    from backend.agents.schemas import DetectiveModelOutput, ExpertModelOutput, ParserModelOutput, model_schema

    hyp = model_schema(DetectiveModelOutput)["properties"]["hypotheses"]["items"]
    assert "title" in hyp["properties"] and "title" in hyp["required"]

    def walk(node: Any) -> None:
        if isinstance(node, dict):
            if isinstance(node.get("properties"), dict):
                missing = set(node.get("required", [])) - set(node["properties"])
                assert not missing, f"обязательные поля без описания в схеме: {missing}"
            for v in node.values():
                walk(v)
        elif isinstance(node, list):
            for v in node:
                walk(v)

    for m in (DetectiveModelOutput, ExpertModelOutput, ParserModelOutput):
        walk(model_schema(m))
