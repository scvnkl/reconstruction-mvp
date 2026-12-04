"""Журнал сервера (задание 16): var/logs/nit.log, коды ошибок, ошибки интерфейса, ключ API не попадает в журнал."""
from __future__ import annotations

import logging
from dataclasses import replace

from fastapi.testclient import TestClient

from backend import logs
from backend.app import create_app
from llm_fakes import make_settings

KEY = "sk-" + "x" * 24  # поддельный ключ: проверяем, что журнал его закрывает


def app_with_key(tmp_path):
    settings = replace(make_settings(tmp_path), llm_api_key=KEY)
    return create_app(settings), settings.var_dir


def test_redact_hides_known_keys_and_key_like_text():
    out = logs.redact(f"ключ {KEY}; Authorization: Bearer abcdefghijklmnop; api_key=12345678 и мой-секрет-123",
                      known=["мой-секрет-123"])
    assert KEY not in out and "abcdefghijklmnop" not in out and "12345678" not in out and "мой-секрет-123" not in out
    assert out.count(logs.MASK) == 4


def test_every_api_request_is_logged(tmp_path):
    app, var = app_with_key(tmp_path)
    client = TestClient(app)
    assert client.get("/api/cases").status_code == 200
    assert client.get("/api/cases/nope").status_code == 404
    rows = logs.read_log(var)
    got = {(r["path"], r["status"], r["level"]) for r in rows if r["event"] == "request"}
    assert ("/api/cases", 200, "INFO") in got and ("/api/cases/nope", 404, "WARNING") in got


def test_unhandled_error_gets_code_and_trace_without_key(tmp_path, monkeypatch):
    app, var = app_with_key(tmp_path)

    def boom(*a, **kw):
        raise RuntimeError(f"сломалось при ключе {KEY}")

    monkeypatch.setattr(app.state.storage, "summaries", boom)
    r = TestClient(app).get("/api/cases")
    assert r.status_code == 500
    eid = r.json()["errorId"]
    assert eid in r.json()["detail"] and KEY not in r.text
    row = logs.read_log(var, error_id=eid)[0]
    assert row["level"] == "ERROR" and "сломалось" in row["trace"]
    assert KEY not in logs.log_path(var).read_text(encoding="utf-8")


def test_client_error_lands_in_the_same_log(tmp_path):
    app, var = app_with_key(tmp_path)
    r = TestClient(app).post("/api/logs/client", json={"message": "TypeError: x is undefined", "where": "scene",
                                                        "caseId": "lab-305", "stack": "at reenact (reenact.ts:42)"})
    eid = r.json()["errorId"]
    row = logs.read_log(var, source="web", error_id=eid)[0]
    assert row["event"] == "web_error" and row["where"] == "scene" and "reenact.ts:42" in row["stack"]


def test_read_log_filters_by_level(tmp_path):
    logs.setup_logging(tmp_path)
    logs.event(logging.INFO, "a", "обычное")
    logs.event(logging.ERROR, "b", "ошибка")
    assert [r["msg"] for r in logs.read_log(tmp_path, level="error")] == ["ошибка"]


def test_logs_tool_prints_error_by_code(tmp_path, capsys):
    import importlib.util

    logs.setup_logging(tmp_path)
    logs.event(logging.ERROR, "server_error", "упало", errorId="abcd1234", exc=False)
    spec = importlib.util.spec_from_file_location("logs_tool", logs.Path(__file__).resolve().parent.parent / "tools" / "logs.py")
    tool = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(tool)
    assert tool.main(["--var", str(tmp_path), "--id", "abcd1234"]) == 0
    assert "упало" in capsys.readouterr().out
