"""Потоковый вывод ИИ (задание 16): SSE-методы и потоковый режим адаптера модели."""
from __future__ import annotations

import json
from contextlib import contextmanager

import httpx
import pytest

from backend.agents import llm, progress
from backend.agents.llm import LlmRequest, http_transport
from llm_fakes import ScriptedTransport


def events(text: str) -> list[dict]:
    return [json.loads(line[6:]) for line in text.splitlines() if line.startswith("data: ")]


# --- SSE-методы -------------------------------------------------------------------------------------


def test_detective_stream_sends_stages_text_guard_and_the_same_result(tmp_path):
    from test_agents_mock import detective_ok
    from test_api import build

    client = build(tmp_path, ScriptedTransport(detective_ok()))
    r = client.post("/api/cases/lab-305/detective/propose/stream")
    assert r.status_code == 200 and r.headers["content-type"].startswith("text/event-stream")
    evs = events(r.text)
    kinds = [e["type"] for e in evs]
    assert kinds[0] == "stage" and "delta" in kinds and "guard" in kinds and kinds[-1] == "result"
    text = "".join(e["text"] for e in evs if e["type"] == "delta")
    assert json.loads(text) == detective_ok()             # текст модели — целиком, по кусочкам
    plain = build(tmp_path / "b", ScriptedTransport(detective_ok())).post("/api/cases/lab-305/detective/propose").json()
    assert evs[-1]["data"]["hypotheses"] == plain["hypotheses"]


def test_review_stream_reports_404_as_error_event(tmp_path):
    from test_api import build

    client = build(tmp_path)
    evs = events(client.post("/api/cases/lab-305/detective/review/stream", json={"hypothesisId": "H7"}).text)
    assert evs == [{"type": "error", "status": 404, "detail": "версия H7 не найдена среди принятых"}]


def test_stream_without_model_ends_with_manual_mode_result(tmp_path):
    from test_api import build

    evs = events(build(tmp_path).post("/api/cases/lab-305/detective/propose/stream").text)
    assert evs[-1]["type"] == "result" and evs[-1]["data"]["llmStatus"] == "unavailable"


def test_cached_answer_is_replayed_as_stream(tmp_path):
    from test_agents_mock import detective_ok
    from test_api import build

    build(tmp_path, ScriptedTransport(detective_ok())).post("/api/cases/lab-305/detective/propose")  # кладёт в кэш
    client = build(tmp_path, mode="cache")
    evs = events(client.post("/api/cases/lab-305/detective/propose/stream").text)
    deltas = [e for e in evs if e["type"] == "delta"]
    assert len(deltas) > 1 and all(e["cached"] for e in deltas)
    assert evs[-1]["data"]["llmStatus"] == "ok"


def test_expert_stream_sends_text_guard_and_the_same_result(tmp_path, bpa_result):
    from test_agents_mock import bpa_ok
    from test_api import build

    reply = bpa_ok(bpa_result)
    client = build(tmp_path, ScriptedTransport(reply))
    r = client.post("/api/cases/lab-305/experts/bpa/stream", json={"patternId": "pat_wall_impact"})
    assert r.status_code == 200 and r.headers["content-type"].startswith("text/event-stream")
    evs = events(r.text)
    kinds = [e["type"] for e in evs]
    assert kinds[0] == "stage" and "delta" in kinds and "guard" in kinds and kinds[-1] == "result"
    assert json.loads("".join(e["text"] for e in evs if e["type"] == "delta")) == reply
    plain = build(tmp_path / "b", ScriptedTransport(reply)).post("/api/cases/lab-305/experts/bpa", json={"patternId": "pat_wall_impact"}).json()
    assert evs[-1]["data"]["findings"] == plain["findings"] and evs[-1]["data"]["computed"] == plain["computed"]
    assert evs[-1]["data"]["llmStatus"] == "ok"


def test_expert_stream_without_model_gives_numbers_only(tmp_path):
    from test_api import build

    evs = events(build(tmp_path, mode="off").post("/api/cases/lab-305/experts/chem/stream", json={"sampleId": "smp_mug"}).text)
    assert not [e for e in evs if e["type"] in ("delta", "guard")]   # модели нет — нет и текста модели
    assert evs[-1]["type"] == "result" and evs[-1]["data"]["llmStatus"] == "off" and evs[-1]["data"]["computed"]["match"]["hits"]


def test_expert_stream_reports_404_as_error_event(tmp_path):
    from test_api import build

    evs = events(build(tmp_path).post("/api/cases/lab-305/experts/bpa/stream", json={"patternId": "pat_none"}).text)
    assert evs == [{"type": "error", "status": 404, "detail": "узор pat_none не найден"}]


# --- потоковый режим адаптера ---------------------------------------------------------------------------


class FakeStream:
    def __init__(self, lines: list[str], content_type: str = "text/event-stream", status: int = 200, body: bytes = b""):
        self.lines, self.status_code, self.body = lines, status, body
        self.headers = {"content-type": content_type}
        self.text = body.decode()

    def iter_lines(self):
        yield from self.lines

    def read(self):
        return self.body

    def raise_for_status(self):
        if self.status_code >= 400:
            raise httpx.HTTPStatusError("err", request=httpx.Request("POST", "http://x"), response=httpx.Response(self.status_code, text=self.text))


def fake_stream(monkeypatch, *responses: FakeStream) -> list[dict]:
    sent: list[dict] = []
    queue = list(responses)

    @contextmanager
    def stream(method, url, json=None, headers=None, timeout=None):
        sent.append(json)
        yield queue.pop(0)

    monkeypatch.setattr(llm.httpx, "stream", stream)
    monkeypatch.setattr(llm, "_sleep", lambda s: None)
    return sent


def req(provider: str, got: list) -> LlmRequest:
    return LlmRequest(provider, "https://proxy.gen-api.ru/v1", "qwen-3-8-max", "s", "u", {"type": "object"}, 30,
                      api_key="k", on_delta=lambda text, kind: got.append((kind, text)))


def sse(obj) -> str:
    return "data: " + json.dumps(obj)


def test_openai_stream_collects_answer_and_separates_reasoning(monkeypatch):
    sent = fake_stream(monkeypatch, FakeStream([
        sse({"choices": [{"delta": {"reasoning_content": "думаю…"}}]}),
        "",
        sse({"choices": [{"delta": {"content": '{"ok": '}}]}),
        sse({"choices": [{"delta": {"content": "true}"}}]}),
        "data: [DONE]",
    ]))
    got: list = []
    assert http_transport(req("openai_compat", got)) == '{"ok": true}'
    assert got == [("think", "думаю…"), ("answer", '{"ok": '), ("answer", "true}")]
    assert sent[0]["stream"] is True


def test_server_without_streaming_answers_whole(monkeypatch):
    body = json.dumps({"choices": [{"message": {"content": '{"a": 1}'}}]}).encode()
    fake_stream(monkeypatch, FakeStream([], content_type="application/json", body=body))
    got: list = []
    assert http_transport(req("openai_compat", got)) == '{"a": 1}' and got == [("answer", '{"a": 1}')]


def test_stream_retries_temporary_failure_before_first_piece(monkeypatch):
    fake_stream(monkeypatch, FakeStream([], status=502), FakeStream([sse({"choices": [{"delta": {"content": "{}"}}]})]))
    assert http_transport(req("openai_compat", [])) == "{}"


def test_stream_falls_back_to_json_object(monkeypatch):
    sent = fake_stream(monkeypatch, FakeStream([], status=400, body=b"response_format json_schema unsupported"),
                       FakeStream([sse({"choices": [{"delta": {"content": "{}"}}]})]))
    assert http_transport(req("openai_compat", [])) == "{}"
    assert sent[1]["response_format"] == {"type": "json_object"}


def test_stream_401_is_explained(monkeypatch):
    fake_stream(monkeypatch, FakeStream([], status=401, body=b"invalid api key"))
    with pytest.raises(llm.LlmUnavailable, match="ключ не принят"):
        http_transport(req("openai_compat", []))


def test_ollama_stream(monkeypatch):
    fake_stream(monkeypatch, FakeStream([json.dumps({"message": {"content": '{"x"'}}),
                                         json.dumps({"message": {"content": ": 2}"}, "done": True})],
                                        content_type="application/x-ndjson"))
    got: list = []
    assert http_transport(req("ollama", got)) == '{"x": 2}' and [k for k, _ in got] == ["answer", "answer"]


def test_no_listener_no_stream():
    assert not progress.active()
    progress.emit({"type": "stage"})  # без приёмника — ничего не происходит
