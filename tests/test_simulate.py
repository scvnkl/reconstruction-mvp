"""Сценарий событий с предметами (задание 23): подвинули, бросили, опрокинули; проверка сценария ИИ; описание места."""
from __future__ import annotations

import math

import pytest
from fastapi.testclient import TestClient

from backend.app import create_app
from backend.experts.physics import G
from backend.simulate import ScenarioError, _force_check, ai_scenario, max_throw_speed, scene_brief, simulate, validate_scenario
from contracts import CaseState, Scenario
from llm_fakes import make_settings
from test_layout import room


def run(case, *steps, sid="sc"):
    return simulate(case, Scenario(id=sid, title="проверка", steps=list(steps)))


def check(step, cid):
    return next(c for c in step.checks if c.id == cid)


# --- подвинули ------------------------------------------------------------------------------------------------


def test_move_chair_out_from_under_table():
    r = run(room(), {"id": "s1", "kind": "move", "objectId": "chair", "atS": 3, "toMm": [3300, 1600]})
    s = r.steps[0]
    assert r.verdict == "consistent" and s.verdict == "consistent"
    assert check(s, "path").status == "supported"
    force = check(s, "force")
    assert force.status == "supported" and force.numbers["forceN"] == round(0.35 * s.massKg * G)
    assert s.track[0].t == 3 and s.track[0].centerMm[0] == 3325 and s.track[-1].centerMm == [3300, 450, 1600]
    assert s.startS + s.durationS == pytest.approx(s.track[-1].t, abs=0.01)
    assert s.restsOn == "floor"


def test_move_stops_at_obstacle():
    s = run(room(), {"id": "s1", "kind": "move", "objectId": "chair", "toMm": [600, 1200]}).steps[0]
    assert s.verdict == "inconsistent"
    assert "«кровать»" in check(s, "path").reason
    assert s.endMm[0] >= 2400 + 225 - 5  # упёрся в край кровати (x = 2400), полуширина стула 225


def test_force_thresholds():
    assert _force_check(300, "x").status == "supported"
    assert _force_check(600, "x").status == "unknown"
    assert _force_check(900, "x").status == "contradicted"


def test_steps_see_each_other():
    """Второй шаг видит стул там, куда его передвинул первый: шкаф упрётся в него."""
    r = run(room(),
            {"id": "s2", "kind": "move", "objectId": "wardrobe", "atS": 5, "toMm": [3450, 2700]},
            {"id": "s1", "kind": "move", "objectId": "chair", "atS": 0, "toMm": [3600, 2300]})
    assert [s.stepId for s in r.steps] == ["s1", "s2"]  # по времени, а не по порядку в списке
    assert "«стул»" in check(r.steps[1], "path").reason
    alone = run(room(), {"id": "s2", "kind": "move", "objectId": "wardrobe", "toMm": [3450, 2700]})
    assert check(alone.steps[0], "path").status == "supported"


def test_riders_move_with_support():
    r = run(room(), {"id": "s1", "kind": "move", "objectId": "base", "toMm": [250, 2200]})
    assert r.steps[0].verdict == "consistent"


# --- бросили --------------------------------------------------------------------------------------------------


def test_throw_mug_from_person_onto_bed():
    s = run(room(), {"id": "t", "kind": "throw", "objectId": "mug", "byId": "man", "toId": "bed"}).steps[0]
    assert s.verdict == "consistent" and s.restsOn == "bed"
    dx = math.hypot(1600 - 1500, 1000 - 2400) / 1000
    dy = (500 + 50 - 1400) / 1000
    v = math.sqrt(G * (dy + math.hypot(dx, dy)))
    assert s.numbers["speedMs"] == pytest.approx(v, abs=0.01)
    assert check(s, "speed").status == "supported" and check(s, "target").status == "supported"
    assert s.endMm == [1600, 550, 1000]
    # полёт идёт по параболе: высота в середине выше прямой между концами
    mid = s.track[len(s.track) // 2]
    assert mid.centerMm[1] > (1400 + 550) / 2


def test_throw_hits_wardrobe_on_the_way():
    s = run(room(), {"id": "t", "kind": "throw", "objectId": "mug", "fromMm": [1000, 1400, 2700], "toMm": [3500, 2700]}).steps[0]
    assert s.verdict == "inconsistent"
    assert "«шкаф»" in check(s, "target").reason
    assert s.endMm[0] < 2000  # упала перед шкафом


def test_heavy_things_are_not_thrown():
    s = run(room(), {"id": "t", "kind": "throw", "objectId": "wardrobe", "toMm": [1500, 2600]}).steps[0]
    assert check(s, "speed").status == "contradicted" and "не бросают" in check(s, "speed").reason


def test_throw_speed_limit_by_mass():
    assert max_throw_speed(0.3) == 25.0
    assert max_throw_speed(6.0) == pytest.approx(math.sqrt(50), abs=1e-9)


def test_low_ceiling_flattens_throw_and_blocks_tall_target():
    low = room(roomMm={"width": 4000, "height": 2300, "depth": 3000})
    s = run(low, {"id": "t", "kind": "throw", "objectId": "mug", "fromMm": [200, 1000, 200], "toId": "wardrobe"}).steps[0]
    assert check(s, "ceiling").status == "supported"
    assert max(p.centerMm[1] for p in s.track) <= 2300 - 50 + 1
    s2 = run(low, {"id": "t", "kind": "throw", "objectId": "chair", "toId": "wardrobe"}).steps[0]
    assert check(s2, "target").status == "contradicted" and "не поместится" in check(s2, "target").reason


def test_unknown_mass_is_a_gap():
    s = run(room(), {"id": "t", "kind": "throw", "objectId": "knife", "toMm": [1500, 1500]}).steps[0]
    assert check(s, "support").status == "unknown" and s.verdict == "gaps"


# --- опрокинули -----------------------------------------------------------------------------------------------


def test_wardrobe_falls_onto_bed_and_leans():
    s = run(room(), {"id": "p", "kind": "topple", "objectId": "wardrobe", "toId": "bed"}).steps[0]
    tip = check(s, "tip")
    assert tip.status == "unknown" and "«кровать»" in tip.reason
    # передняя грань шкафа (z = 2400) касается края кровати (z = 2000, высота 500): tg α = 400 / 500
    assert abs(tip.numbers["tiltDeg"] - math.degrees(math.atan2(400, 500))) <= 1.5
    assert s.restsOn == "bed"
    force = check(s, "force").numbers["forceN"]
    assert force == round(s.massKg * G * 0.3 / 1.2)


def test_chair_falls_flat_on_free_floor():
    s = run(room(), {"id": "p", "kind": "topple", "objectId": "chair", "toMm": [3325, 1800]}).steps[0]
    assert check(s, "tip").status == "supported" and s.restsOn == "floor"
    end = s.track[-1]
    assert abs(end.pitchDeg) == 90 or abs(end.rollDeg) == 90
    # лёг: центр на высоте половины глубины стула
    assert end.centerMm[1] == pytest.approx(225, abs=1)
    ts = [p.t for p in s.track]
    assert ts == sorted(ts)


def test_things_on_toppled_furniture_fall():
    s = run(room(), {"id": "p", "kind": "topple", "objectId": "base", "toMm": [1500, 1000]}).steps[0]
    assert any("телевизор" in n for n in s.notes)


def test_deterministic():
    steps = [{"id": "a", "kind": "topple", "objectId": "wardrobe", "toId": "bed", "atS": 1},
             {"id": "b", "kind": "throw", "objectId": "mug", "byId": "man", "toId": "bed", "atS": 4}]
    assert run(room(), *steps).model_dump() == run(room(), *steps).model_dump()


# --- проверка сценария и ответа ИИ ------------------------------------------------------------------------------


def test_validate_scenario_errors():
    sc = Scenario(id="sc", title="x", steps=[
        {"id": "a", "kind": "move", "objectId": "ghost", "toMm": [100, 100]},
        {"id": "b", "kind": "move", "objectId": "door", "toMm": [100, 100]},
        {"id": "c", "kind": "move", "objectId": "chair", "toMm": [5000, 100]},
        {"id": "d", "kind": "move", "objectId": "chair", "toId": "nowhere"},
        {"id": "e", "kind": "move", "objectId": "chair", "toMm": [100, 100], "byId": "mug"},
        {"id": "f", "kind": "move", "objectId": "chair", "toMm": [100, 100], "fromMm": [1, 1, 1]},
    ])
    errors = validate_scenario(room(), sc)
    joined = " | ".join(errors)
    for text in ("ghost", "часть стены", "вне комнаты", "nowhere", "не человек", "только у броска"):
        assert text in joined
    with pytest.raises(ScenarioError):
        simulate(room(), sc)


def test_ai_scenario_is_always_proposed():
    raw = {"id": "ai1", "title": "версия ИИ", "status": "confirmed", "origin": "human",
           "steps": [{"id": "a", "kind": "throw", "objectId": "mug", "fromId": "man", "toId": "bed"}]}
    sc, errors = ai_scenario(room(), raw)
    assert errors == [] and sc.origin == "ai" and sc.status == "proposed"
    sc, errors = ai_scenario(room(), {**raw, "steps": [{"id": "a", "kind": "fly", "objectId": "mug", "toId": "bed"}]})
    assert sc is None and errors
    sc, errors = ai_scenario(room(), {**raw, "steps": [{"id": "a", "kind": "move", "objectId": "sofa", "toId": "bed"}]})
    assert sc is None and "sofa" in errors[0]


def test_scene_brief_has_refs_and_rules_not_tasks_for_numbers():
    b = scene_brief(room(), CaseState())
    ids = {i.id: i for i in b.items}
    assert ids["tv"].restsOn == "base" and ids["wall"].restsOn == "wall" and ids["door"].movable is False
    assert ids["mug"].throwable and not ids["wardrobe"].throwable
    assert ids["man"].kind == "person"
    assert set(b.stepKinds) == {"move", "throw", "topple"}
    assert any("считает сервер" in r for r in b.rules)


# --- API -----------------------------------------------------------------------------------------------------


@pytest.fixture
def client(tmp_path):
    return TestClient(create_app(make_settings(tmp_path, "off")))


def test_api_simulate_save_delete_on_demo_case(client):
    case = client.get("/api/cases/lab-305").json()["case"]
    mug = next(o for o in case["objects"] if o["kind"] == "item" and o.get("pointMm"))
    sc = {"id": "sc1", "title": "кружку бросили", "steps": [
        {"id": "s1", "kind": "throw", "objectId": mug["id"], "toMm": [1000, 1000], "atS": 10}]}
    r = client.post("/api/cases/lab-305/simulate", json=sc)
    assert r.status_code == 200, r.text
    assert r.json()["steps"][0]["track"]
    assert client.put("/api/cases/lab-305/scenarios/sc1", json=sc).status_code == 200
    assert client.get("/api/cases/lab-305").json()["state"]["scenarios"][0]["id"] == "sc1"
    assert client.put("/api/cases/lab-305/scenarios/other", json=sc).status_code == 422
    ai = {**sc, "id": "ai1", "origin": "ai", "status": "confirmed"}
    r = client.put("/api/cases/lab-305/scenarios/ai1", json=ai)
    assert r.status_code == 422 and "proposed" in r.json()["detail"]
    assert client.put("/api/cases/lab-305/scenarios/ai1", json={**ai, "status": "proposed"}).status_code == 200
    assert client.delete("/api/cases/lab-305/scenarios/sc1").status_code == 204
    assert client.delete("/api/cases/lab-305/scenarios/sc1").status_code == 404
    bad = {**sc, "steps": [{**sc["steps"][0], "objectId": "nobody"}]}
    assert client.post("/api/cases/lab-305/simulate", json=bad).status_code == 422
    brief = client.get("/api/cases/lab-305/scene-brief").json()
    assert brief["caseId"] == "lab-305" and any(i["kind"] == "furniture" for i in brief["items"])
    assert any(h["id"] for h in brief["hypotheses"]) or brief["hypotheses"] == []
