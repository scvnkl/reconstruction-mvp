"""API и хранение (задание 06): TestClient на настоящем деле lab-305 и временном каталоге var/."""
from __future__ import annotations

import json
import os
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend import storage as storage_mod
from backend.agents.llm import LlmClient, LlmUnavailable
from backend.agents.runner import Runtime
from backend.api.deps import get_runtime
from backend.app import create_app
from backend.auto_threads import thread_id
from llm_fakes import ScriptedTransport, make_settings

ROOT = Path(__file__).resolve().parents[1]
LAB = "lab-305"
TRUTH_MARKERS = ("trueOriginMm", "noiseSeed", "trueMotionXZ")
BELOV_LINK = thread_id("same_entity", "belov", "unknown1")


def down(_req):
    raise LlmUnavailable("сервер модели недоступен (тест)", "unavailable")


def build(tmp_path: Path, transport=down, mode: str = "live", web_dist: Path | None = None) -> TestClient:
    settings = make_settings(tmp_path, mode)
    if web_dist is not None:
        settings = type(settings)(**{**settings.__dict__, "web_dist": web_dist})
    app = create_app(settings)
    app.dependency_overrides[get_runtime] = lambda: Runtime(LlmClient(settings, transport), settings.var_dir)
    return TestClient(app)


@pytest.fixture
def client(tmp_path):
    return build(tmp_path)


def threads(client: TestClient) -> dict[str, dict]:
    return {t["id"]: t for t in client.get(f"/api/cases/{LAB}").json()["state"]["threads"]}


def state_file(tmp_path: Path) -> Path:
    return tmp_path / "var" / LAB / "state.json"


# --- дело и защита truth/ ---------------------------------------------------------------


def test_open_case_and_nothing_from_truth(client):
    r = client.get(f"/api/cases/{LAB}")
    assert r.status_code == 200
    body = r.json()
    assert body["case"]["id"] == LAB and body["case"]["board"]["threads"]
    assert not any(m in r.text for m in TRUTH_MARKERS)
    assert [c["id"] for c in client.get("/api/cases").json()].count(LAB) == 1


def test_server_never_opens_truth(client, monkeypatch):
    opened: list[str] = []
    real_open = Path.open
    real_read = Path.read_text

    def spy_open(self, *a, **k):
        opened.append(str(self))
        return real_open(self, *a, **k)

    def spy_read(self, *a, **k):
        opened.append(str(self))
        return real_read(self, *a, **k)

    monkeypatch.setattr(Path, "open", spy_open)
    monkeypatch.setattr(Path, "read_text", spy_read)
    client.get(f"/api/cases/{LAB}")
    client.get("/api/cases")
    client.get(f"/api/cases/{LAB}/ach")
    client.get(f"/api/cases/{LAB}/media/truth/bpa_spec.json")
    assert opened and not any("/truth/" in p or p.endswith("/truth") for p in opened)


@pytest.mark.parametrize("path", [
    "../case.json", "..%2Fcase.json", "media/../case.json", "spectra/../../lab-305/case.json",
    "truth/bpa_spec.json", "media/../truth/bpa_spec.json", "../truth/bpa_spec.json", "%2E%2E/case.json",
    "fixtures/claims.json", "case.json", "media/missing.jpg", "/etc/passwd", "..\\case.json",
])
def test_media_traversal_and_truth_rejected(client, path):
    r = client.get(f"/api/cases/{LAB}/media/{path}")
    assert r.status_code == 404, path
    assert not any(m in r.text for m in TRUTH_MARKERS)


def test_media_serves_spectra_with_content_type(client):
    r = client.get(f"/api/cases/{LAB}/media/spectra/smp_mug.json")
    assert r.status_code == 200 and r.headers["content-type"].startswith("application/json")
    assert r.json() == json.loads((ROOT / "cases" / LAB / "spectra" / "smp_mug.json").read_text(encoding="utf-8"))


def test_media_serves_files_from_media_dir(tmp_path):
    cases = tmp_path / "cases"
    (cases / LAB / "media").mkdir(parents=True)
    (cases / LAB / "case.json").write_text((ROOT / "cases" / LAB / "case.json").read_text(encoding="utf-8"), encoding="utf-8")
    png = b"\x89PNG\r\n\x1a\n" + b"\0" * 16
    (cases / LAB / "media" / "wall.png").write_bytes(png)
    settings = make_settings(tmp_path, "off")
    settings = type(settings)(**{**settings.__dict__, "cases_dir": cases})
    client = TestClient(create_app(settings))
    for url in ("media/wall.png", "wall.png"):
        r = client.get(f"/api/cases/{LAB}/media/{url}")
        assert r.status_code == 200 and r.headers["content-type"] == "image/png" and r.content == png


@pytest.mark.parametrize("case_id", ["..", "truth", "lab-305%2F..", "nope"])
def test_bad_case_ids(client, case_id):
    assert client.get(f"/api/cases/{case_id}").status_code == 404


# --- нити -------------------------------------------------------------------------------


def test_auto_thread_unknown1_belov_is_proposed(client):
    t = threads(client)[BELOV_LINK]
    assert {t["from"], t["to"]} == {"unknown1", "belov"}
    assert t["kind"] == "same_entity" and t["origin"] == "algorithm" and t["status"] == "proposed"
    assert "20:05" in t["note"] and "20:07" in t["note"]


def test_auto_threads_derived_and_same_place_are_confirmed(client):
    ts = threads(client).values()
    derived = {(t["from"], t["to"]) for t in ts if t["kind"] == "derived_from"}
    assert ("lr_mug_gcms", "smp_mug") in derived and ("smp_mug", "mug") in derived
    assert ("pat_wall_impact", "src_photo_wall") in derived
    assert all(t["status"] == "confirmed" for t in ts if t["kind"] in ("derived_from", "same_place"))
    # отождествление алгоритм сам не подтверждает никогда
    assert all(t["status"] == "proposed" for t in ts if t["kind"] == "same_entity" and t["origin"] == "algorithm")


def test_create_confirm_reject_and_persist_after_restart(tmp_path):
    client = build(tmp_path)
    r = client.post(f"/api/cases/{LAB}/threads", json={"from": "belov", "to": "mug", "kind": "relates",
                                                       "note": "чай", "author": "Иванова"})
    assert r.status_code == 201
    own = r.json()
    assert own["origin"] == "human" and own["status"] == "confirmed" and own["confirmedBy"] == "Иванова"

    r = client.patch(f"/api/cases/{LAB}/threads/{BELOV_LINK}", json={"status": "confirmed", "author": "Иванова"})
    assert r.status_code == 200
    assert r.json()["status"] == "confirmed" and r.json()["confirmedBy"] == "Иванова" and r.json()["confirmedAt"]

    derived = next(t for t in threads(client).values() if t["kind"] == "derived_from")
    r = client.patch(f"/api/cases/{LAB}/threads/{derived['id']}", json={"status": "rejected"})
    assert r.status_code == 200 and r.json()["status"] == "rejected"

    # «перезапуск»: новое приложение на том же var/
    again = threads(build(tmp_path))
    assert again[own["id"]]["note"] == "чай"
    assert again[BELOV_LINK]["status"] == "confirmed" and again[derived["id"]]["status"] == "rejected"

    events = [e["action"] for e in client.get(f"/api/cases/{LAB}/runs").json()["events"]]
    assert events == ["thread_created", "thread_updated", "thread_updated"]


def test_human_thread_cannot_be_confirmed_only_deleted(client):
    own = client.post(f"/api/cases/{LAB}/threads", json={"from": "belov", "to": "mug"}).json()
    assert client.patch(f"/api/cases/{LAB}/threads/{own['id']}", json={"status": "rejected"}).status_code == 409
    assert client.patch(f"/api/cases/{LAB}/threads/{own['id']}", json={"note": "новая"}).json()["note"] == "новая"
    assert client.delete(f"/api/cases/{LAB}/threads/{own['id']}").status_code == 204
    assert own["id"] not in threads(client)
    assert client.delete(f"/api/cases/{LAB}/threads/{own['id']}").status_code == 404


def test_only_own_threads_can_be_deleted(client):
    assert client.delete(f"/api/cases/{LAB}/threads/th_mug_belov").status_code == 403   # из case.json
    assert client.delete(f"/api/cases/{LAB}/threads/{BELOV_LINK}").status_code == 403    # автонить
    client.patch(f"/api/cases/{LAB}/threads/{BELOV_LINK}", json={"status": "rejected"})
    assert client.delete(f"/api/cases/{LAB}/threads/{BELOV_LINK}").status_code == 403    # решение по ней — тоже не своя нить


def test_thread_validation(client):
    url = f"/api/cases/{LAB}/threads"
    assert client.post(url, json={"from": "belov", "to": "nobody"}).status_code == 422
    assert client.post(url, json={"from": "belov", "to": "belov"}).status_code == 422
    assert client.post(url, json={"from": "belov", "to": "mug", "origin": "ai"}).status_code == 422   # extra=forbid
    assert client.patch(f"{url}/th_missing", json={"status": "confirmed"}).status_code == 404
    # человек может сам связать два лица как одно (same_entity)
    assert client.post(url, json={"from": "belov", "to": "unknown1", "kind": "same_entity"}).status_code == 201


# --- атомарная запись состояния ---------------------------------------------------------------


def test_state_write_is_atomic(tmp_path, monkeypatch):
    client = build(tmp_path)
    client.post(f"/api/cases/{LAB}/threads", json={"from": "belov", "to": "mug", "note": "первая"})
    before = state_file(tmp_path).read_text(encoding="utf-8")

    def broken_replace(src, dst):
        raise OSError("диск отказал")

    monkeypatch.setattr(storage_mod.os, "replace", broken_replace)
    r = client.post(f"/api/cases/{LAB}/threads", json={"from": "belov", "to": "stand", "note": "вторая"})
    monkeypatch.undo()
    # ошибка не роняет сервер: ответ 500 с кодом, стек — в журнале под тем же кодом
    assert r.status_code == 500 and r.json()["errorId"] in r.json()["detail"]
    from backend.logs import read_log
    logged = read_log(tmp_path / "var", error_id=r.json()["errorId"])
    assert logged and "диск отказал" in logged[0]["trace"]

    assert state_file(tmp_path).read_text(encoding="utf-8") == before        # старый файл цел
    assert [p.name for p in state_file(tmp_path).parent.iterdir() if p.name.endswith(".tmp")] == []
    notes = [t.get("note") for t in threads(client).values() if t["origin"] == "human"]
    assert notes == ["первая"]


def test_atomic_write_uses_replace_in_same_dir(tmp_path, monkeypatch):
    calls = []
    real = os.replace
    monkeypatch.setattr(storage_mod.os, "replace", lambda a, b: (calls.append((Path(a), Path(b))), real(a, b)))
    target = tmp_path / "x" / "state.json"
    storage_mod.atomic_write_text(target, "{}")
    assert target.read_text() == "{}" and calls[0][0].parent == target.parent and calls[0][1] == target


def test_corrupt_free_state_after_many_writes(tmp_path):
    client = build(tmp_path)
    for i in range(5):
        client.post(f"/api/cases/{LAB}/threads", json={"from": "belov", "to": "mug", "note": str(i)})
    data = json.loads(state_file(tmp_path).read_text(encoding="utf-8"))
    assert [t["note"] for t in data["threads"]] == ["0", "1", "2", "3", "4"]
    assert len({t["id"] for t in data["threads"]}) == 5


# --- эксперты без модели и с моделью ------------------------------------------------------------


def test_bpa_without_model_returns_algorithm_numbers(client):
    r = client.post(f"/api/cases/{LAB}/experts/bpa", json={"patternId": "pat_wall_impact"})
    assert r.status_code == 200
    body = r.json()
    assert body["llmStatus"] == "unavailable" and body["findings"] == []
    assert body["computed"]["medianMm"] == [730.1, 1150.1, 1649.9]
    assert body["computed"]["heightRangeMm"] == [1133.1, 1168.3]
    assert len(body["computed"]["threads"]) == 12 and len(body["computed"]["cloudMm"]) == 200


def test_manual_mode_off(tmp_path):
    client = build(tmp_path, mode="off")
    body = client.post(f"/api/cases/{LAB}/experts/bpa", json={"patternId": "pat_floor_drips"}).json()
    assert body["llmStatus"] == "off" and body["computed"]["resultantLength"] > 0.9


def test_chem_without_model(client):
    body = client.post(f"/api/cases/{LAB}/experts/chem", json={"sampleId": "smp_mug"}).json()
    assert body["llmStatus"] == "unavailable"
    assert body["computed"]["match"]["hits"][0]["substanceId"]
    body = client.post(f"/api/cases/{LAB}/experts/chem", json={"sampleId": "smp_stand"}).json()
    assert body["computed"]["match"] is None and body["computed"]["presumptive"][0]["test"] == "kastle_meyer"


def test_expert_bad_input(client):
    assert client.post(f"/api/cases/{LAB}/experts/bpa", json={"patternId": "pat_none"}).status_code == 404
    assert client.post(f"/api/cases/{LAB}/experts/chem", json={"sampleId": "smp_none"}).status_code == 404
    assert client.post(f"/api/cases/{LAB}/experts/bpa", json={}).status_code == 422


def test_parse_without_model_writes_nothing(client, tmp_path):
    r = client.post(f"/api/cases/{LAB}/statements/stmt_belov/parse")
    assert r.status_code == 200 and r.json()["llmStatus"] == "unavailable" and r.json()["draft"]["claims"] == []
    assert not state_file(tmp_path).exists()
    assert client.post(f"/api/cases/{LAB}/statements/stmt_none/parse").status_code == 404


def test_detective_without_model(client):
    r = client.post(f"/api/cases/{LAB}/detective/propose")
    assert r.status_code == 200 and r.json()["llmStatus"] == "unavailable" and r.json()["hypotheses"] == []


def test_bpa_with_model_stores_ai_thread_as_proposed(tmp_path):
    reply = {
        "findings": [{"text": "Источник брызг находился у рабочего стола.", "status": "computed",
                      "citations": ["pat_wall_impact"]}],
        "limitations": [],
        "proposedThreads": [{"from": "pat_wall_impact", "to": "lab_desk", "kind": "relates", "note": "брызги у стола"}],
    }
    transport = ScriptedTransport(reply)
    client = build(tmp_path, transport)
    body = client.post(f"/api/cases/{LAB}/experts/bpa", json={"patternId": "pat_wall_impact"}).json()
    assert body["llmStatus"] == "ok" and body["findings"][0]["status"] == "computed"
    ai = [t for t in threads(client).values() if t["origin"] == "ai"]
    assert len(ai) == 1 and ai[0]["status"] == "proposed" and ai[0]["to"] == "lab_desk"
    # контекст эксперта шёл по подтверждённым нитям: штатив связан с брызгами нитью человека
    sent = json.loads(transport.requests[0].user)
    assert "stand" in {c["id"] for c in sent["context"]["cards"]}
    r = client.patch(f"/api/cases/{LAB}/threads/{ai[0]['id']}", json={"status": "confirmed", "author": "эксперт"})
    assert r.json()["status"] == "confirmed" and r.json()["confirmedBy"] == "эксперт"


def test_detective_context_has_results_and_unconfirmed_threads_excluded(tmp_path):
    transport = ScriptedTransport("не JSON", "опять не JSON")
    client = build(tmp_path, transport)
    body = client.post(f"/api/cases/{LAB}/detective/propose").json()
    assert body["llmStatus"] == "fallback"
    ctx = json.loads(transport.requests[0].user)["context"]
    experts = {(x["expert"], x.get("patternId") or x.get("sampleId")) for x in ctx["results"]}
    assert ("bpa", "pat_wall_impact") in experts and ("chem", "smp_mug") in experts
    assert "cloudMm" not in json.dumps(ctx["results"])
    # предложенная алгоритмом нить-отождествление в контекст не попадает
    assert not any(t["kind"] == "same_entity" for t in ctx["threads"])


# --- проверка утверждений, версии, ACH -------------------------------------------------------------


def test_claims_check_accepts_seconds_and_clock_and_asks_to_clarify(client):
    claims = [
        {"kind": "at", "objectId": "belov", "placeId": "lobby", "t": 7500},
        {"kind": "at", "objectId": "belov", "placeId": "lobby", "t": "20:05"},
        {"kind": "throughout", "objectId": "belov", "placeId": "outside", "from": "19:40", "to": None},
        {"kind": "at", "objectId": "nobody", "placeId": "lobby", "t": "20:05"},
        {"kind": "teleport"},
    ]
    items = client.post(f"/api/cases/{LAB}/claims/check", json={"claims": claims}).json()["items"]
    assert items[0]["result"]["status"] == "supported" and items[1]["claim"]["t"] == 7500
    assert items[1]["result"] == items[0]["result"]
    assert items[2]["clarify"] == ["to"] and items[2]["result"] is None
    assert "nobody" in items[3]["error"] and items[4]["error"]


def test_hypotheses_ach_and_next_checks_from_fixture(client, tmp_path):
    fixture = json.loads((ROOT / "cases" / LAB / "fixtures" / "hypotheses.json").read_text(encoding="utf-8"))
    body = {"hypotheses": fixture["hypotheses"], "checks": fixture.get("checks", [])}
    r = client.put(f"/api/cases/{LAB}/hypotheses", json=body)
    assert r.status_code == 200, r.text
    expected = fixture["expected"]
    ach = client.get(f"/api/cases/{LAB}/ach").json()
    assert ach["ranking"] == expected["ranking"] == ["H2", "H3", "H1"] and ach["tie"] is False
    for row in ach["rows"]:
        exp = expected["ach"][row["hypothesisId"]]
        assert row["inconsistent"] == exp["inconsistent"] and row["score"] == pytest.approx(exp["score"])
        assert {c["predictionId"]: c["mark"] for c in row["cells"]} == exp["cells"]
    ranked = client.get(f"/api/cases/{LAB}/next-checks").json()
    assert [x["checkId"] for x in ranked] == expected["checksOrder"]
    assert {x["checkId"]: x["diagnosticity"] for x in ranked} == expected["checksDiagnosticity"]
    saved = build(tmp_path).get(f"/api/cases/{LAB}").json()["state"]["hypotheses"]
    assert [h["id"] for h in saved] == ["H1", "H2", "H3"]


def test_hypotheses_validation(client):
    bad = {"hypotheses": [{"id": "H1", "title": "x", "predictions": [
        {"id": "p1", "claim": {"kind": "at", "objectId": "ghost", "placeId": "lobby", "t": 1}, "expect": True}]}],
        "checks": [{"id": "K1", "label": "?", "options": ["да", "нет"], "outcomes": {"H9": 0}}]}
    r = client.put(f"/api/cases/{LAB}/hypotheses", json=bad)
    assert r.status_code == 422 and "ghost" in r.text and "H9" in r.text
    assert client.get(f"/api/cases/{LAB}/ach").json()["rows"] == []


def test_clarifications_and_card_positions(client, tmp_path):
    item = {"id": "cl1", "statementId": "stmt_belov", "quote": "в 20:05",
            "claim": {"kind": "at", "objectId": "belov", "placeId": "lobby", "t": 7500}}
    assert client.put(f"/api/cases/{LAB}/clarifications", json=[item]).status_code == 200
    assert client.put(f"/api/cases/{LAB}/clarifications", json=[{**item, "statementId": "nope"}]).status_code == 422
    assert client.put(f"/api/cases/{LAB}/card-positions", json={"belov": {"x": 10, "y": 20}}).status_code == 200
    state = build(tmp_path).get(f"/api/cases/{LAB}").json()["state"]
    assert state["clarifications"][0]["id"] == "cl1" and state["cardPositions"]["belov"] == {"x": 10, "y": 20}


# --- здоровье и интерфейс ----------------------------------------------------------------------------


def test_health_in_manual_mode(tmp_path):
    body = build(tmp_path, mode="off").get("/api/health").json()
    assert body["llm"]["available"] is False and body["llm"]["mode"] == "off"


def test_web_dist_served_with_spa_fallback(tmp_path):
    dist = tmp_path / "dist"
    (dist / "assets").mkdir(parents=True)
    (dist / "index.html").write_text("<!doctype html><title>Нить</title>", encoding="utf-8")
    (dist / "assets" / "app.js").write_text("console.log(1)", encoding="utf-8")
    client = build(tmp_path, web_dist=dist)
    assert "Нить" in client.get("/").text
    assert client.get("/assets/app.js").headers["content-type"].startswith(("text/javascript", "application/javascript"))
    assert "Нить" in client.get("/board/lab-305").text                     # маршрут интерфейса
    for bad in ("/%2E%2E/%2E%2E/etc/passwd", "/assets/%2E%2E/%2E%2E/%2E%2E/case.json"):
        r = client.get(bad)
        assert "root:" not in r.text and "schemaVersion" not in r.text, bad
    assert client.get("/api/nothing").status_code == 404
    assert client.get(f"/api/cases/{LAB}").status_code == 200


def test_physics_of_saved_hypotheses(client):
    empty = client.get(f"/api/cases/{LAB}/physics").json()
    assert empty["plans"] == [] and len(empty["facts"]) == 1
    fixture = json.loads((ROOT / "cases" / LAB / "fixtures" / "hypotheses.json").read_text(encoding="utf-8"))
    client.put(f"/api/cases/{LAB}/hypotheses", json={"hypotheses": fixture["hypotheses"], "checks": fixture["checks"]})
    report = client.get(f"/api/cases/{LAB}/physics").json()
    assert {p["hypothesisId"]: p["verdict"] for p in report["plans"]} == {"H1": "inconsistent", "H2": "consistent", "H3": "gaps"}
    assert report["facts"][0]["compatible"] == ["strike_sitting"]
    # ровно то, что лежит в эталоне сцены
    expected = json.loads((ROOT / "cases" / LAB / "fixtures" / "physics.json").read_text(encoding="utf-8"))
    assert report["plans"] == expected["plans"]
