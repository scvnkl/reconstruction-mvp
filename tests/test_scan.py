"""Импорт скана помещения (задание 21): синтетический RoomPlan с известной комнатой → дело в миллиметрах."""
from __future__ import annotations

import io
import json
import sys
import zipfile
from pathlib import Path

import pytest

from backend.scan import ScanError, build_case, read_package
from contracts import Case

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools"))
import synth_scan as synth  # noqa: E402


@pytest.fixture(scope="module")
def lab():
    pkg, frames, _ = read_package(synth.build(synth.lab_room()))
    case, report = build_case(pkg, frames, "own-test", "Комната для теста")
    return Case.model_validate(case), report


def by_label(case: Case, label: str):
    return next(f for f in case.furniture if f.label == label)


def near(a, b, tol=3):
    return all(abs(x - y) <= tol for x, y in zip(a, b))


def test_room_comes_back_in_case_frame(lab) -> None:
    case, report = lab
    # повёрнутая на 23° и сдвинутая комната возвращается к углу (0, 0), стены вдоль осей, пол на нуле
    assert (case.roomMm.width, case.roomMm.depth, case.roomMm.height) == (5200, 3800, 2700)
    assert case.floorMm is None and report.rectangular
    assert (report.walls, report.doors, report.windows, report.objects) == (4, 1, 1, 7)


def test_furniture_positions_and_turns(lab) -> None:
    case, _ = lab
    table = by_label(case, "стол")
    assert table.model == "table" and table.yawDeg == 0  # 3° от стены — ровно
    assert near(table.minMm, [500, 0, 150]) and near(table.maxMm, [1900, 750, 950])
    wardrobe = by_label(case, "шкаф")
    assert near(wardrobe.minMm, [4600, 0, 300]) and near(wardrobe.maxMm, [5200, 2000, 1500])
    sofa = by_label(case, "диван")
    assert sofa.yawDeg == pytest.approx(30, abs=0.2)
    assert near([(sofa.minMm[0] + sofa.maxMm[0]) / 2, (sofa.minMm[2] + sofa.maxMm[2]) / 2], [2900, 2400])
    assert near([sofa.maxMm[0] - sofa.minMm[0], sofa.maxMm[2] - sofa.minMm[2]], [2000, 900])
    fridge = by_label(case, "холодильник")
    assert fridge.model == "appliance" and fridge.minMm[0] == 0  # 25 мм от стены — прижат
    low = by_label(case, "тумба")
    assert low.minMm[2] == 0 and low.scan.confidence == "low"
    assert {f.label for f in case.furniture if f.model == "chair"} == {"стул 1", "стул 2"}


def test_door_at_bottom_wall_and_window(lab) -> None:
    case, _ = lab
    door = by_label(case, "дверь")
    assert near(door.minMm, [3850, 0, 3750]) and near(door.maxMm, [4750, 2050, 3800])
    window = by_label(case, "окно")
    assert near(window.minMm, [700, 900, 0]) and near(window.maxMm, [1900, 2300, 80])


def test_colors_from_frames(lab) -> None:
    case, report = lab
    want = {"стол": (150, 98, 60), "диван": (120, 40, 45), "шкаф": (225, 220, 205), "стул 1": (40, 70, 140)}
    for label, rgb in want.items():
        got = by_label(case, label).color
        assert got, label
        rgb_got = tuple(int(got[i:i + 2], 16) for i in (1, 3, 5))
        # грани освещены по-разному (в синтетике бока на 10 % темнее верха) — цвет между тенью и светом
        assert all(0.85 * b - 8 <= a <= b + 8 for a, b in zip(rgb_got, rgb)), (label, got, rgb)
    assert report.colored >= 6 and report.frames == 16


def test_low_confidence_is_reported(lab) -> None:
    _, report = lab
    assert any("тумба" in c and "не уверен" in c for c in report.check)


def test_same_scan_same_case() -> None:
    blob = synth.build(synth.lab_room())
    a = build_case(*read_package(blob)[:2], "x", "x")[0]
    b = build_case(*read_package(blob)[:2], "x", "x")[0]
    assert a == b


def test_other_turn_and_origin_same_room() -> None:
    # тот же зал, снятый с другого места и под другим углом, даёт те же размеры и мебель
    a = build_case(*read_package(synth.build(synth.lab_room(), frames=False))[:2], "x", "x")[0]
    world = synth.World(yaw=-131, shift=(3.2, -1.1, -2.4))
    b = build_case(*read_package(synth.build(synth.lab_room(), world=world, frames=False))[:2], "x", "x")[0]
    assert a["roomMm"] == b["roomMm"]
    for fa, fb in zip(a["furniture"], b["furniture"]):
        assert fa["label"] == fb["label"] and near(fa["minMm"], fb["minMm"], 2) and near(fa["maxMm"], fb["maxMm"], 2)


def test_l_shaped_room_and_stairs() -> None:
    pkg, frames, _ = read_package(synth.build(synth.l_room(), frames=False))
    raw, report = build_case(pkg, frames, "own-l", "Г-образная")
    case = Case.model_validate(raw)
    assert not report.rectangular
    assert (case.roomMm.width, case.roomMm.depth) == (6000, 4000)
    assert sorted(map(tuple, case.floorMm)) == sorted([(0, 0), (6000, 0), (6000, 2200), (3500, 2200), (3500, 4000), (0, 4000)])
    steps = [f for f in case.furniture if f.model == "step"]
    assert len(steps) == 8 and steps[-1].maxMm[1] == 1400
    # подъём к ближней стене (z = 0): последняя ступень — у неё
    assert steps[-1].minMm[2] < steps[0].minMm[2]
    door = by_label(case, "дверь")
    assert near(door.minMm, [2100, 0, 3950]) and near(door.maxMm, [2900, 2050, 4000])
    assert any("лестница" in c for c in report.check) and any("кадров" in c for c in report.check)


def test_bare_scan_json_is_accepted() -> None:
    blob = synth.build(synth.lab_room(), frames=False)
    text = zipfile.ZipFile(io.BytesIO(blob)).read("Скан 1/scan.json")
    pkg, frames, _ = read_package(text)
    assert len(pkg.walls) == 4 and frames == {}


@pytest.mark.parametrize("blob, msg", [
    (b"not json", "JSON"),
    (json.dumps({"format": "other"}).encode(), "nitscan"),
    (json.dumps({"format": "nitscan", "version": 1, "walls": []}).encode(), "ни одной стены"),
    (json.dumps({"format": "nitscan", "version": 1, "walls": [{"id": "w", "transform": [1, 2], "dimensions": [1, 1, 0]}]}).encode(), "transform"),
    (b"PK\x03\x04broken", "zip"),
])
def test_bad_packages_are_explained(blob: bytes, msg: str) -> None:
    with pytest.raises(ScanError, match=msg):
        read_package(blob)


def test_zip_reads_only_expected_files() -> None:
    buf = io.BytesIO()
    scan = json.loads(zipfile.ZipFile(io.BytesIO(synth.build(synth.lab_room(), frames=False))).read("Скан 1/scan.json"))
    scan["frames"] = [{"file": "../evil.jpg", "transform": [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
                       "intrinsics": [1, 0, 0, 0, 1, 0, 0, 0, 1], "capturedSize": [10, 10]}]
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("scan.json", json.dumps(scan))
        z.writestr("../evil.jpg", b"x")
        z.writestr("notes.sh", b"rm -rf /")
    pkg, frames, extra = read_package(buf.getvalue())
    assert frames == {} and extra == {}


def as_ipad_app_writes(blob: bytes) -> bytes:
    """Тот же скан, как его пишет «Нить.Скан» (ios/NitScan.swiftpm): папка nitscan-<UUID>, UUID вместо имён,
    ключи по алфавиту, пол с многоугольником (iOS 17), дверь со ссылкой на стену, USDZ и CapturedRoom рядом."""
    with zipfile.ZipFile(io.BytesIO(blob)) as z:
        names = [n for n in z.namelist() if not n.endswith("/")]
        root = next(n for n in names if n.endswith("scan.json"))[: -len("scan.json")]
        files = {n[len(root):]: z.read(n) for n in names}
    scan = json.loads(files.pop("scan.json"))
    uid = {}

    def u(old: str) -> str:
        return uid.setdefault(old, f"{len(uid):08X}-0000-4000-8000-000000000000")

    for key in ("walls", "doors", "windows", "openings", "objects"):
        for s in scan[key]:
            s["id"] = u(s["id"])
            if s.get("parent"):
                s["parent"] = u(s["parent"])
            if key != "objects":
                s.setdefault("polygon", [])
    wall = scan["walls"][0]
    scan["floors"] = [{"id": u("floor"), "transform": wall["transform"], "dimensions": [5.2, 3.8, 0], "confidence": "high",
                       "polygon": [[-2.6, -1.9, 0], [2.6, -1.9, 0], [2.6, 1.9, 0], [-2.6, 1.9, 0]]}]
    scan["app"], scan["device"], scan["system"] = "Нить.Скан 1.0", "iPad", "iPadOS 18.1"
    folder = "nitscan-6F1A2B3C-0000-4000-8000-000000000000"
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr(f"{folder}/scan.json", json.dumps(scan, ensure_ascii=False, indent=2, sort_keys=True))
        for name, b in files.items():
            z.writestr(f"{folder}/{name}", b)
        z.writestr(f"{folder}/room.usdz", b"PK\x03\x04usdz")
        z.writestr(f"{folder}/capturedroom.json", b'{"walls": [], "version": 2}')
    return buf.getvalue()


def test_package_from_ipad_app_is_read() -> None:
    pkg, frames, extra = read_package(as_ipad_app_writes(synth.build(synth.lab_room())))
    assert len(frames) == 16 and set(extra) == {"room.usdz", "capturedroom.json"}
    assert pkg.doors[0].parent in {w.id for w in pkg.walls} and pkg.floors[0].polygon
    case, report = build_case(pkg, frames, "own-ipad", "Скан с iPad")
    case = Case.model_validate(case)
    # UUID, порядок ключей и пол из iOS 17 ничего не меняют: та же комната, та же мебель, те же цвета
    assert (case.roomMm.width, case.roomMm.depth) == (5200, 3800)
    assert (report.walls, report.doors, report.windows, report.objects, report.colored) == (4, 1, 1, 7, 7)
    assert case.summary.startswith("Комната из скана (iPad, 05.12.2026): стен 4, дверей 1, окон 1, предметов 7.")
