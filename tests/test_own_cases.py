"""Свои дела (задание 21): новое дело из скана через API, хранение в var/cases, показательные — только чтение."""
from __future__ import annotations

import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.app import create_app
from llm_fakes import make_settings

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools"))
import synth_scan as synth  # noqa: E402


@pytest.fixture
def api(tmp_path):
    settings = make_settings(tmp_path, "off")
    return TestClient(create_app(settings)), settings


@pytest.fixture(scope="module")
def scan() -> bytes:
    return synth.build(synth.lab_room())


def post(client: TestClient, blob: bytes, title: str = "Квартира на Первомайской"):
    return client.post("/api/cases/import-scan", params={"title": title}, content=blob,
                       headers={"content-type": "application/octet-stream"})


def test_import_creates_own_case(api, scan) -> None:
    client, settings = api
    r = post(client, scan)
    assert r.status_code == 201, r.text
    body = r.json()
    cid = body["case"]["id"]
    assert cid.startswith("own-") and body["case"]["own"] is True
    assert body["report"]["furniture"] == 9 and body["report"]["colored"] == 7
    # в реестре — рядом с показательными, с пометкой
    summaries = {c["id"]: c for c in client.get("/api/cases").json()}
    assert summaries[cid]["own"] is True and summaries["lab-305"]["own"] is False
    case = client.get(f"/api/cases/{cid}").json()["case"]
    assert case["title"] == "Квартира на Первомайской" and case["roomMm"]["width"] == 5200
    # файлы лежат в var/cases/<id>, исходный скан и кадры сохранены, показательные не тронуты
    root = settings.var_dir / "cases" / cid
    assert (root / "case.json").is_file() and (root / "scan" / "scan.json").is_file()
    assert len(list((root / "scan" / "frames").glob("*.jpg"))) == 16
    assert not (settings.cases_dir / cid).exists()
    # состояние своего дела пишется так же, как у показательного
    assert client.put(f"/api/cases/{cid}/card-positions", json={}).status_code == 200


def test_same_scan_twice_gets_new_id(api, scan) -> None:
    client, _ = api
    a = post(client, scan).json()["case"]["id"]
    b = post(client, scan).json()["case"]["id"]
    assert a != b and b.startswith(a)


def test_delete_own_case_only(api, scan) -> None:
    client, settings = api
    cid = post(client, scan).json()["case"]["id"]
    assert client.delete(f"/api/cases/{cid}").status_code == 204
    assert client.get(f"/api/cases/{cid}").status_code == 404
    assert not (settings.var_dir / "cases" / cid).exists()
    r = client.delete("/api/cases/lab-305")
    assert r.status_code == 403 and "Показательное" in r.json()["detail"]
    assert client.get("/api/cases/lab-305").status_code == 200
    assert client.delete("/api/cases/nope").status_code == 404


@pytest.mark.parametrize("blob, status, text", [
    (b"", 422, "пустой файл"),
    (b"hello", 422, "JSON"),
    (b'{"format": "nitscan", "version": 1, "walls": []}', 422, "ни одной стены"),
])
def test_bad_upload_explained(api, blob, status, text) -> None:
    client, settings = api
    r = post(client, blob)
    assert r.status_code == status and text in r.json()["detail"]
    assert not (settings.var_dir / "cases").exists() or not any((settings.var_dir / "cases").iterdir())


def test_title_required(api, scan) -> None:
    client, _ = api
    assert client.post("/api/cases/import-scan", content=scan).status_code == 422
    assert post(client, scan, title="").status_code == 422


def test_reserved_ids_are_not_cases(api) -> None:
    client, _ = api
    assert client.get("/api/cases/cases").status_code == 404
