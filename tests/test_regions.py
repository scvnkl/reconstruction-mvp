"""Региональные стандарты (задание 23): метки улик по опоре, единицы, даты и форма отчёта для РФ, США, ЕС, Китая."""
from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.api.report import build_report
from backend.app import create_app
from backend.evidence import evidence_markers, marker_shape, marker_support
from backend.regions import STANDARDS, feet
from contracts import CaseState, load_case
from llm_fakes import make_settings
from test_layout import room

ROOT = Path(__file__).resolve().parents[1]
WHEN = datetime(2026, 12, 5, 13, 7, tzinfo=timezone.utc)


def test_marker_support_floor_surface_wall_side():
    case = room()
    assert marker_support(case, (1500, 0, 2600)) == ("floor", None)
    assert marker_support(case, (3300, 750, 200)) == ("surface", "table")  # кружка на столе
    assert marker_support(case, (1000, 1200, 0)) == ("wall", None)  # брызги на верхней стене
    assert marker_support(case, (2000, 1000, 2700)) == ("side", "wardrobe")  # на боку шкафа
    assert marker_support(case, (2000, 1200, 1500)) == ("air", None)
    assert [marker_shape(s) for s in ("floor", "surface", "wall", "side", "air")] == ["tent", "tent", "sticker", "sticker", "tent"]


# Те же ожидания проверяет web/src/scene/evidenceSupport.test.ts: номера и опоры совпадают в отчёте, на плане и в 3D.
DEMO = {
    "lab-305": {"pat_wall_impact": "wall", "pat_floor_drips": "floor", "mug": "surface", "stand": "surface", "box": "floor"},
    "stairs-02": {"pat_step_wall": "wall", "briefcase": "floor", "glasses": "surface"},
}


@pytest.mark.parametrize("case_id", sorted(DEMO))
def test_demo_markers(case_id):
    case = load_case(ROOT / "cases" / case_id / "case.json")
    markers = evidence_markers(case)
    assert [m.number for m in markers] == list(range(1, len(markers) + 1))
    sup = {m.id: marker_support(case, m.pointMm)[0] for m in markers}
    for mid, want in DEMO[case_id].items():
        assert sup[mid] == want, (mid, sup[mid])


def test_units_and_dates():
    assert feet(1250) == "4′ 1″ (1,25 м)"
    assert feet(304.8) == "1′ 0″ (0,30 м)"
    assert STANDARDS["ru"].date(WHEN) == "05.12.2026"
    assert STANDARDS["us"].date(WHEN) == "12/05/2026" and STANDARDS["us"].time(WHEN) == "1:07 PM"
    assert STANDARDS["eu"].date(WHEN) == "2026-12-05"
    assert STANDARDS["cn"].date(WHEN) == "2026年12月05日"


@pytest.mark.parametrize("code, must", [
    ("ru", ["# Приложение специалиста к протоколу осмотра места происшествия", "УПК РФ", "Перечень следов и предметов",
            "треугольная табличка", "наклейка-указатель", "Заключительная часть", "Не является процессуальным документом"]),
    ("us", ["# Отчёт об осмотре места преступления", "Crime Scene Report", "NIJ", "Evidence Log", "Chain of Custody",
            "складной маркер-домик", "самоклеящийся маркер", "′", "12/05/2026"]),
    ("eu", ["ENFSI", "ISO/IEC 17020", "Exhibit list", "Прослеживаемость", "2026-12-05", "Authorisation"]),
    ("cn", ["现场勘验笔录", "提取痕迹、物证登记", "物证标牌", "2026年12月05日", "见证人"]),
])
def test_report_forms(tmp_path, code, must):
    case = load_case(ROOT / "cases" / "lab-305" / "case.json")
    md = build_report(case, CaseState(), make_settings(tmp_path, "off"), [], [], WHEN, standard=code)
    for text in must:
        assert text in md, (code, text)
    # разбор 1–7 общий для всех форм
    for title in ("## 1. Дело", "## 4. Матрица версий", "## 7. Журнал", "## 8.", "## 9.", "## 10."):
        assert title in md
    # номер и вид каждой таблички — из кода
    evidence = md.split("## 8.")[1].split("## 9.")[0]
    for m in evidence_markers(case):
        assert f"| {m.number} | {m.label} |" in evidence


def test_report_lists_scenarios_and_api_param(tmp_path):
    c = TestClient(create_app(make_settings(tmp_path, "off")))
    case = c.get("/api/cases/lab-305").json()["case"]
    mug = next(o for o in case["objects"] if o["kind"] == "item" and o.get("pointMm"))
    sc = {"id": "sc1", "title": "кружку бросили к двери", "steps": [
        {"id": "s1", "kind": "throw", "objectId": mug["id"], "toMm": [1000, 1000], "atS": 10}]}
    assert c.put("/api/cases/lab-305/scenarios/sc1", json=sc).status_code == 200
    r = c.get("/api/cases/lab-305/report", params={"standard": "us"})
    assert r.status_code == 200 and "Evidence Log" in r.text and "report-us.md" in r.headers["content-disposition"]
    assert "кружку бросили к двери" in r.text and "События с предметами" in r.text
    assert c.get("/api/cases/lab-305/report", params={"standard": "mars"}).status_code == 422
    assert "протоколу осмотра" in c.get("/api/cases/lab-305/report").text
