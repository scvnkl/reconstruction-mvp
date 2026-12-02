"""Тесты эталонного расчёта брызг (tools/bpa_reference.py).

Эти же проверки должен проходить backend/experts/bpa.py (задание 02):
скопируйте тесты и замените импорт.
"""
import json
import math
import sys
from pathlib import Path

import numpy as np
import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
import bpa_reference as bpa  # noqa: E402

CASE = json.loads((ROOT / "cases/lab-305/case.json").read_text(encoding="utf-8"))
SPEC = json.loads((ROOT / "cases/lab-305/truth/bpa_spec.json").read_text(encoding="utf-8"))
SURFACES = {s["id"]: s for s in CASE["surfaces"]}
WALL = SURFACES["wall_west"]


def test_impact_angle_known_values():
    assert bpa.impact_angle_deg(5, 10) == pytest.approx(30.0)
    assert bpa.impact_angle_deg(4, 4) == pytest.approx(90.0)
    assert bpa.impact_angle_deg(5, 4) == pytest.approx(90.0)  # ширина > длины: круглое пятно


def test_angle_range_contains_value():
    lo, hi = bpa.impact_angle_range_deg(3.0, 5.0, 0.2)
    assert lo < bpa.impact_angle_deg(3.0, 5.0) < hi


def test_surface_frame_must_be_right_handed():
    bad = dict(WALL, right=[0, 0, 1])
    with pytest.raises(ValueError):
        bpa.surface_frame(bad)


def test_noise_free_stains_recover_origin_exactly():
    truth = [750.0, 1150.0, 1650.0]
    pat = SPEC["patterns"][0]
    stains = [bpa.generate_impact_stain(s["id"], truth, s["positionMm"], WALL, s["widthMm"]) for s in pat["stains"]]
    for s in stains:
        s.update(measureErrorMm=0.0, directionErrorDeg=0.0)
    res = bpa.solve_origin(stains, SURFACES, samples=50)
    assert np.allclose(res["bestMm"], truth, atol=0.5)
    assert res["rmsLineDistanceMm"] < 0.5


def test_origin_behind_surface_is_rejected():
    with pytest.raises(ValueError):
        bpa.generate_impact_stain("x", [-100, 1000, 1000], [0, 1200, 1200], WALL, 3.0)


def test_lab305_origin_is_at_seated_head_height_near_desk():
    stains = [s for s in CASE["stains"] if s["patternId"] == "pat_wall_impact"]
    res = bpa.solve_origin(stains, SURFACES)
    lo, hi = res["heightRangeMm"]
    assert 900 <= lo < hi <= 1400            # версия H2: удар сидящему за столом
    x, _, z = res["medianMm"]
    x0, z0, x1, z1 = next(p for p in CASE["places"] if p["id"] == "lab_desk")["rectMm"]
    assert x0 <= x <= x1 and z0 <= z <= z1
    truth = np.array(SPEC["patterns"][0]["trueOriginMm"])
    assert np.all(np.array(res["p5Mm"]) - 30 <= truth) and np.all(truth <= np.array(res["p95Mm"]) + 30)


def test_result_is_deterministic_for_fixed_seed():
    stains = [s for s in CASE["stains"] if s["patternId"] == "pat_wall_impact"]
    assert bpa.solve_origin(stains, SURFACES, seed=0) == bpa.solve_origin(stains, SURFACES, seed=0)


def test_too_few_stains():
    stains = [s for s in CASE["stains"] if s["patternId"] == "pat_wall_impact"][:2]
    with pytest.raises(ValueError):
        bpa.solve_origin(stains, SURFACES)


def test_drips_point_from_desk_to_ladder():
    drips = [s for s in CASE["stains"] if s["patternId"] == "pat_floor_drips"]
    res = bpa.drip_direction(drips, SURFACES)
    assert res["resultantLength"] > 0.9
    places = {p["id"]: p for p in CASE["places"]}
    c = lambda r: ((r[0] + r[2]) / 2, (r[1] + r[3]) / 2)  # noqa: E731
    (ax, az), (bx, bz) = c(places["lab_desk"]["rectMm"]), c(places["lab_ladder"]["rectMm"])
    assert bpa.angle_between_xz(res["directionXZ"], [bx - ax, bz - az]) < 15


def test_uncertainty_is_honest():
    res = bpa.coverage(SPEC, "pat_wall_impact", trials=100, samples=300, seed=3)
    assert 0.8 <= res["heightCoverage"] <= 0.98


def test_cards_svg_has_all_stains():
    stains = [s for s in CASE["stains"] if s["patternId"] == "pat_wall_impact"]
    svg = bpa.stain_cards_svg(stains, "тест")
    assert svg.count("<ellipse") == len(stains)
    assert not math.isnan(float(svg.split('width="')[1].split("mm")[0]))
