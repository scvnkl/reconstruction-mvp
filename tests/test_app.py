"""Каркас API (задание 01): дело отдаётся, truth/ и чужие пути — нет."""
from __future__ import annotations

from fastapi.testclient import TestClient

from backend.app import app

client = TestClient(app)


def test_health() -> None:
    r = client.get("/api/health")
    assert r.status_code == 200
    assert r.json()["llm"]["model"]


def test_cases_list() -> None:
    ids = [c["id"] for c in client.get("/api/cases").json()]
    assert "lab-305" in ids


def test_case_view_without_truth() -> None:
    r = client.get("/api/cases/lab-305")
    assert r.status_code == 200
    body = r.json()
    assert body["case"]["title"] == "Лаборатория 305"
    assert body["case"]["board"]["threads"][0]["from"]
    assert body["state"]["threads"] == []
    text = r.text
    assert "trueOriginMm" not in text and "noiseSeed" not in text and "_truth" not in text


def test_path_traversal_and_truth_blocked() -> None:
    for bad in ("..", "truth", "lab-305%2F..%2F..", "lab-305/truth"):
        assert client.get(f"/api/cases/{bad}").status_code == 404, bad
