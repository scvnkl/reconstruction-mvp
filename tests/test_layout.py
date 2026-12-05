"""Перестановка мебели своего дела с проверкой физики (задание 23): стены, соседи, опоры, потолок, навесные шкафы."""
from __future__ import annotations

import json
import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.app import create_app
from backend.layout import Box, LayoutError, dependents, overlap_xz, place, rests_on, tucked
from contracts import Case, FurniturePatch
from llm_fakes import make_settings

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools"))
import synth_scan as synth  # noqa: E402


def room(**over) -> Case:
    """4 × 3 м, потолок 2,6 м. Кровать у верхней стены, стол у правой со стулом под ним, шкаф внизу,
    навесной шкафчик на левой стене над тумбой, на тумбе телевизор, дверь в нижней стене."""
    raw = {
        "schemaVersion": 2, "id": "own-test", "title": "Комната", "startClock": "12:00",
        "roomMm": {"width": 4000, "height": 2600, "depth": 3000},
        "furniture": [
            {"id": "bed", "label": "кровать", "model": "bed", "minMm": [800, 0, 0], "maxMm": [2400, 500, 2000]},
            {"id": "table", "label": "стол", "model": "table", "minMm": [2800, 0, 0], "maxMm": [4000, 750, 700]},
            {"id": "chair", "label": "стул", "model": "chair", "minMm": [3100, 0, 300], "maxMm": [3550, 900, 750]},
            {"id": "wardrobe", "label": "шкаф", "model": "cabinet", "minMm": [2000, 0, 2400], "maxMm": [3000, 2000, 3000]},
            {"id": "base", "label": "тумба", "model": "cabinet", "minMm": [0, 0, 300], "maxMm": [500, 800, 1800]},
            {"id": "wall", "label": "шкафчик", "model": "cabinet", "minMm": [0, 1300, 400], "maxMm": [350, 2000, 1500]},
            {"id": "tv", "label": "телевизор", "model": "tv", "minMm": [100, 800, 800], "maxMm": [300, 1300, 1600]},
            {"id": "door", "label": "дверь", "model": "door", "minMm": [3200, 0, 2950], "maxMm": [4000, 2050, 3000]},
        ],
        "objects": [
            {"id": "mug", "label": "кружка", "kind": "item", "model": "mug", "pointMm": [3300, 750, 200]},
            {"id": "knife", "label": "нож", "kind": "item", "pointMm": [1500, 0, 2600]},
            {"id": "man", "label": "Мужчина", "kind": "person", "pointMm": [1500, 0, 2400]},
        ],
    }
    raw.update(over)
    return Case.model_validate(raw)


def move(case: Case, fid: str, **kw):
    return place(case, fid, FurniturePatch(**kw))


# --- что на чём стоит -------------------------------------------------------------------------------------


def test_supports_floor_carrier_wall():
    case = room()
    get = lambda i: Box.of(case.get("furniture", i))  # noqa: E731
    assert rests_on(case, get("bed")) == "floor"
    assert rests_on(case, get("tv")) == "base"  # низ телевизора на верху тумбы
    assert rests_on(case, get("wall")) == "wall"  # висит на левой стене, под ним 500 мм пустоты
    assert dependents(case, "base") == ["tv"]
    assert dependents(case, "bed") == []


def test_chair_tucked_under_table_is_not_collision():
    case = room()
    chair, table = Box.of(case.get("furniture", "chair")), Box.of(case.get("furniture", "table"))
    assert overlap_xz(chair, table) > 0
    assert tucked(chair, table)
    # а шкаф под стол не задвинуть
    assert not tucked(Box.of(case.get("furniture", "wardrobe")), table)


# --- перестановка: можно -------------------------------------------------------------------------------


def test_move_on_floor_and_rotate():
    case = room()
    boxes, support, notes = move(case, "chair", centerMm=[1600, 2300], yawDeg=90)
    pose = boxes["chair"].pose()
    assert support == "floor" and notes == []
    assert pose["yawDeg"] == 90
    assert pose["minMm"] == [1375, 0, 2075] and pose["maxMm"] == [1825, 900, 2525]
    # к кровати вплотную можно, на 25 мм в неё — нет
    with pytest.raises(LayoutError, match="кровать"):
        move(case, "chair", centerMm=[1600, 2200])


def test_dependents_ride_with_support():
    case = room()
    boxes, support, notes = move(case, "base", centerMm=[250, 2200])
    assert set(boxes) == {"base", "tv"}
    assert boxes["tv"].cz - boxes["base"].cz == pytest.approx(1200 - 1050)
    assert boxes["tv"].y0 == 800
    assert any("телевизор" in n for n in notes)


def test_put_on_carrier_centres_on_it():
    case = room()
    with pytest.raises(LayoutError, match="заходит в стену"):  # глубиной 800 мм на стол в 700 мм у стены
        move(case, "tv", onId="table")
    with pytest.raises(LayoutError, match="стул"):  # спинка задвинутого стула выше столешницы
        move(case, "tv", onId="table", yawDeg=90)
    boxes, support, _ = move(case, "tv", onId="table", yawDeg=90, centerMm=[3300, 150])
    assert support == "table"
    tv = boxes["tv"]
    assert tv.y0 == 750 and (tv.cx, tv.cz) == (3300, 150) and tv.yaw == 90


def test_wall_cabinet_slides_along_wall_and_snaps():
    case = room()
    boxes, support, _ = move(case, "wall", centerMm=[200, 2300])  # отвели на 25 мм от стены — прижмётся
    w = boxes["wall"]
    assert support == "wall" and w.y0 == 1300
    assert w.cx - w.hw == pytest.approx(0, abs=1)


def test_falls_when_support_leaves():
    case = room()
    boxes, support, notes = move(case, "tv", centerMm=[1500, 2600])
    assert support == "floor" and boxes["tv"].y0 == 0
    assert any("упадёт" in n for n in notes)


def test_blocking_door_is_a_note_not_an_error():
    case = room()
    boxes, _, notes = move(case, "chair", centerMm=[3600, 2600])
    assert any("дверь" in n for n in notes)


def test_scan_overlap_may_be_reduced_not_worsened():
    """Скан поставил стул чуть в кровать: отодвинуть можно, задвинуть глубже — нет."""
    case = room()
    raw = case.model_dump()
    raw["furniture"].append({"id": "stool", "label": "табурет", "model": "bench",
                             "minMm": [2300, 0, 1000], "maxMm": [2700, 450, 1400]})
    case = Case.model_validate(raw)
    move(case, "stool", centerMm=[2550, 1200])  # пересечение меньше, чем было
    with pytest.raises(LayoutError, match="кровать"):
        move(case, "stool", centerMm=[2300, 1200])


# --- перестановка: нельзя ------------------------------------------------------------------------------


@pytest.mark.parametrize("kw, text", [
    ({"centerMm": [1600, 1000]}, "упирается в «кровать»"),
    ({"centerMm": [100, 2600]}, "заходит в стену"),
    ({"centerMm": [3800, 1500], "yawDeg": 45}, "заходит в стену"),
])
def test_impossible_moves(kw, text):
    with pytest.raises(LayoutError, match=text):
        move(room(), "chair", **kw)


def test_ceiling():
    move(room(), "wardrobe", onId="bed", centerMm=[1600, 1000])  # 500 + 2000 < 2600
    with pytest.raises(LayoutError, match="потолок"):
        move(room(roomMm={"width": 4000, "height": 2400, "depth": 3000}), "wardrobe", onId="bed", centerMm=[1600, 1000])


def test_centre_must_be_over_support():
    with pytest.raises(LayoutError, match="упадёт"):
        move(room(), "chair", onId="bed", centerMm=[2600, 1000])


def test_not_a_carrier_and_not_on_itself():
    with pytest.raises(LayoutError, match="нет ровного верха"):
        move(room(), "tv", onId="chair")
    with pytest.raises(LayoutError, match="стоит на нём самом"):
        move(room(), "base", onId="tv")


def test_wall_mount_rules():
    with pytest.raises(LayoutError, match="стены рядом нет"):
        move(room(), "wall", centerMm=[1500, 2600])
    with pytest.raises(LayoutError, match="не вешают на стену"):
        move(room(), "chair", onId="wall")


def test_doors_and_windows_are_fixed():
    with pytest.raises(LayoutError, match="часть стены"):
        move(room(), "door", centerMm=[1000, 2950])


def test_l_shaped_room_corner():
    """В вырезанный угол Г-образной комнаты предмет не встанет, даже если все его углы — в комнате."""
    case = room(floorMm=[[0, 0], [4000, 0], [4000, 1800], [2500, 1800], [2500, 3000], [0, 3000]],
                furniture=[{"id": "box", "label": "ящик", "model": "cabinet", "minMm": [100, 0, 100], "maxMm": [600, 500, 600]}],
                objects=[])
    with pytest.raises(LayoutError, match="заходит в стену"):
        move(case, "box", centerMm=[3000, 2400])
    with pytest.raises(LayoutError, match="заходит в стену"):  # угол контура (2500, 1800) внутри ящика
        move(case, "box", centerMm=[2500, 1800])
    move(case, "box", centerMm=[2200, 2600])


# --- API ---------------------------------------------------------------------------------------------------


@pytest.fixture
def client(tmp_path):
    return TestClient(create_app(make_settings(tmp_path, "off")))


def own_case(client: TestClient) -> str:
    r = client.post("/api/cases/import-scan", params={"title": "Квартира"}, content=synth.build(synth.lab_room(), frames=False),
                    headers={"content-type": "application/octet-stream"})
    assert r.status_code == 201, r.text
    return r.json()["case"]["id"]


def test_api_move_remembers_scan_pose_and_resets(client):
    cid = own_case(client)
    case = client.get(f"/api/cases/{cid}").json()["case"]
    chair = next(f for f in case["furniture"] if f["model"] == "chair")
    r = client.patch(f"/api/cases/{cid}/furniture/{chair['id']}", json={"centerMm": [700, 2000], "yawDeg": 45})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["restsOn"] == "floor"
    moved = body["furniture"][0]
    assert moved["yawDeg"] == 45 and moved["scanPose"]["minMm"] == chair["minMm"]
    saved = next(f for f in client.get(f"/api/cases/{cid}").json()["case"]["furniture"] if f["id"] == chair["id"])
    assert saved["scanPose"]["maxMm"] == chair["maxMm"]
    # ещё раз — исходное положение не теряется
    client.patch(f"/api/cases/{cid}/furniture/{chair['id']}", json={"centerMm": [800, 2100]})
    r = client.patch(f"/api/cases/{cid}/furniture/{chair['id']}", json={"reset": True})
    assert r.status_code == 200, r.text
    back = r.json()["furniture"][0]
    assert back["minMm"] == chair["minMm"] and back["maxMm"] == chair["maxMm"] and back.get("scanPose") is None
    assert json.dumps(client.get(f"/api/cases/{cid}/runs").json()).count("furniture_moved") == 3


def test_api_rejects_impossible_and_keeps_file(client):
    cid = own_case(client)
    before = client.get(f"/api/cases/{cid}").json()["case"]["furniture"]
    chair = next(f for f in before if f["model"] == "chair")
    r = client.patch(f"/api/cases/{cid}/furniture/{chair['id']}", json={"centerMm": [-300, 1000]})
    assert r.status_code == 422 and "стену" in r.json()["detail"]
    assert client.get(f"/api/cases/{cid}").json()["case"]["furniture"] == before
    assert client.patch(f"/api/cases/{cid}/furniture/nope", json={"yawDeg": 10}).status_code == 404


def test_api_demo_case_is_read_only(client):
    assert client.patch("/api/cases/lab-305/furniture/desk", json={"yawDeg": 10}).status_code == 403
