"""Тесты backend/experts/bpa.py: те же проверки, что в test_bpa_reference.py, плюс сверка с эталоном."""
import json
import math
import sys
from pathlib import Path

import numpy as np
import pytest

from backend.experts import bpa
from contracts import Stain, load_case

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
import bpa_reference as ref  # noqa: E402

CASE = load_case(ROOT / "cases/lab-305/case.json")
SPEC = json.loads((ROOT / "cases/lab-305/truth/bpa_spec.json").read_text(encoding="utf-8"))
SURFACES = {s.id: s for s in CASE.surfaces}
SURF_DICTS = {s.id: s.model_dump() for s in CASE.surfaces}
WALL = SURFACES["wall_west"]
IMPACT = "pat_wall_impact"
DRIPS = "pat_floor_drips"


@pytest.fixture(autouse=True)
def _fresh_cache():
    bpa.clear_cache()
    yield
    bpa.clear_cache()


def with_stains(stains: list[dict], pattern_id: str = IMPACT):
    """Копия дела, где у узора pattern_id заменены пятна."""
    others = [s for s in CASE.stains if s.patternId != pattern_id]
    new = [Stain.model_validate({"patternId": pattern_id, "sourceId": "src_photo_wall", "reviewed": True,
                                 "measureErrorMm": 0.0, "directionErrorDeg": 0.0, **s}) for s in stains]
    return CASE.model_copy(update={"stains": others + new})


def raw_stains(pattern_id: str) -> list[dict]:
    return [s.model_dump() for s in CASE.stains if s.patternId == pattern_id and s.reviewed]


def test_source_id_exists():
    assert any(s.id == "src_photo_wall" for s in CASE.sources), "поправьте sourceId в with_stains"


# --- проверки из эталона ---------------------------------------------------

def test_impact_angle_known_values():
    assert bpa.impact_angle_deg(5, 10) == pytest.approx(30.0)
    assert bpa.impact_angle_deg(4, 4) == pytest.approx(90.0)
    assert bpa.impact_angle_deg(5, 4) == pytest.approx(90.0)


def test_angle_range_contains_value():
    lo, hi = bpa.impact_angle_range_deg(3.0, 5.0, 0.2)
    assert lo < bpa.impact_angle_deg(3.0, 5.0) < hi


def test_surface_frame_must_be_right_handed():
    bad = WALL.model_copy(update={"right": [0, 0, 1]})
    with pytest.raises(ValueError):
        bpa.surface_frame(bad)


def test_noise_free_stains_recover_origin_exactly():
    truth = [750.0, 1150.0, 1650.0]
    pat = SPEC["patterns"][0]
    stains = []
    for s in pat["stains"]:
        g = ref.generate_impact_stain(s["id"], truth, s["positionMm"], SURF_DICTS["wall_west"], s["widthMm"])
        stains.append(g)
    res = bpa.solve_origin(with_stains(stains), IMPACT, samples=50)
    assert np.allclose(res.bestMm, truth, atol=0.5)
    assert res.rmsLineDistanceMm < 0.5


def test_lab305_origin_is_at_seated_head_height_near_desk():
    res = bpa.solve_origin(CASE, IMPACT)
    lo, hi = res.heightRangeMm
    assert 900 <= lo < hi <= 1400
    x, _, z = res.medianMm
    x0, z0, x1, z1 = next(p for p in CASE.places if p.id == "lab_desk").rectMm
    assert x0 <= x <= x1 and z0 <= z <= z1
    truth = np.array(SPEC["patterns"][0]["trueOriginMm"])
    assert np.all(np.array(res.p5Mm) - 30 <= truth) and np.all(truth <= np.array(res.p95Mm) + 30)


def test_result_is_deterministic_for_fixed_seed():
    a = bpa.solve_origin(CASE, IMPACT, seed=0)
    bpa.clear_cache()
    assert a == bpa.solve_origin(CASE, IMPACT, seed=0)


def test_too_few_stains():
    with pytest.raises(ValueError, match="трёх"):
        bpa.solve_origin(with_stains(raw_stains(IMPACT)[:2]), IMPACT)


def test_drips_point_from_desk_to_ladder():
    res = bpa.drip_direction(CASE, DRIPS)
    assert res.resultantLength > 0.9
    places = {p.id: p for p in CASE.places}
    c = lambda r: ((r[0] + r[2]) / 2, (r[1] + r[3]) / 2)  # noqa: E731
    (ax, az), (bx, bz) = c(places["lab_desk"].rectMm), c(places["lab_ladder"].rectMm)
    assert bpa.angle_between_xz(res.directionXZ, [bx - ax, bz - az]) < 15


def test_uncertainty_is_honest():
    pat = next(p for p in SPEC["patterns"] if p["id"] == IMPACT)
    wall = SURF_DICTS[pat["surfaceId"]]
    truth = np.asarray(pat["trueOriginMm"], float)
    clean = [ref.generate_impact_stain(s["id"], truth, s["positionMm"], wall, s["widthMm"]) for s in pat["stains"]]
    err_mm, err_deg = pat.get("measureErrorMm", 0.2), pat.get("directionErrorDeg", 3.0)
    rng = np.random.default_rng(3)
    trials, hits = 100, 0
    for i in range(trials):
        noisy = []
        for s in clean:
            n = dict(s)
            n["widthMm"] = max(0.3, s["widthMm"] + rng.uniform(-err_mm, err_mm))
            n["lengthMm"] = max(n["widthMm"], s["lengthMm"] + rng.uniform(-err_mm, err_mm))
            n["directionDeg"] = (s["directionDeg"] + rng.uniform(-err_deg, err_deg)) % 360
            n.update(measureErrorMm=err_mm, directionErrorDeg=err_deg)
            noisy.append(n)
        res = bpa.solve_origin(with_stains(noisy), IMPACT, samples=300, seed=4 + i)
        hits += res.p5Mm[1] <= truth[1] <= res.p95Mm[1]
    assert 0.8 <= hits / trials <= 0.98


# --- совпадение с эталоном --------------------------------------------------

@pytest.mark.parametrize("seed,samples", [(0, 2000), (7, 500)])
def test_matches_reference_numbers(seed, samples):
    mine = bpa.solve_origin(CASE, IMPACT, samples=samples, seed=seed)
    theirs = ref.solve_origin(raw_stains(IMPACT), SURF_DICTS, samples=samples, seed=seed)
    for key in ("bestMm", "medianMm", "p5Mm", "p95Mm", "heightRangeMm"):
        assert getattr(mine, key) == pytest.approx(theirs[key], abs=0.1), key
    assert mine.rmsLineDistanceMm == pytest.approx(theirs["rmsLineDistanceMm"], abs=0.1)
    assert mine.conditionNumber == pytest.approx(theirs["conditionNumber"], rel=1e-6)
    assert [a.model_dump() for a in mine.angles] == theirs["angles"]
    assert mine.stainIds == theirs["stainIds"] and mine.warnings == theirs["warnings"]


def test_drips_match_reference():
    mine = bpa.drip_direction(CASE, DRIPS)
    theirs = ref.drip_direction(raw_stains(DRIPS), SURF_DICTS)
    assert mine.model_dump(exclude={"patternId"}) == theirs


# --- поведение модуля -------------------------------------------------------

def test_only_reviewed_stains_are_used():
    stains = [s.model_copy(update={"reviewed": s.id != "st01"}) for s in CASE.stains]
    res = bpa.solve_origin(CASE.model_copy(update={"stains": stains}), IMPACT)
    assert "st01" not in res.stainIds and len(res.stainIds) == 11
    assert [t.stainId for t in res.threads] == res.stainIds


def test_wrong_pattern_kind_and_unknown_pattern():
    with pytest.raises(ValueError, match="drip_trail"):
        bpa.solve_origin(CASE, DRIPS)
    with pytest.raises(ValueError, match="impact"):
        bpa.drip_direction(CASE, IMPACT)
    with pytest.raises(ValueError, match="не найден"):
        bpa.solve_origin(CASE, "pat_missing")


def test_3d_extras():
    res = bpa.solve_origin(CASE, IMPACT)
    assert len(res.cloudMm) == bpa.CLOUD_POINTS
    stains = {s.id: s for s in CASE.stains}
    med = np.array(res.medianMm)
    for t in res.threads:
        start, end = np.array(t.startMm), np.array(t.endMm)
        assert t.startMm == stains[t.stainId].positionMm
        # конец нити ближе к медиане, чем пятно, и почти в ней: прямые сходятся
        assert np.linalg.norm(end - med) < np.linalg.norm(start - med)
        assert np.linalg.norm(end - med) < 100
    lo, hi = np.array(res.p5Mm), np.array(res.p95Mm)
    inside = [(lo <= np.array(p)) & (np.array(p) <= hi) for p in res.cloudMm]
    assert 0.6 < np.mean([i.all() for i in inside]) < 1.0


def test_thread_end_is_on_back_line():
    res = bpa.solve_origin(CASE, IMPACT)
    stains = [s for s in CASE.stains if s.id in res.stainIds]
    P, W, L, G, _, _, N, U, R = bpa._arrays(stains, SURFACES)
    dirs = bpa.back_dirs(W, L, G, N, U, R)
    for i, t in enumerate(res.threads):
        d = np.array(t.endMm) - P[i]
        assert np.linalg.norm(d - (d @ dirs[i]) * dirs[i]) < 0.2   # на прямой
        assert d @ dirs[i] > 0                                      # в сторону от стены


def test_cache_returns_independent_copies():
    a = bpa.solve_origin(CASE, IMPACT)
    a.conditionNumber = 1e8
    a.warnings.append("испорчено")
    b = bpa.solve_origin(CASE, IMPACT)
    assert b.conditionNumber < 1e6 and "испорчено" not in b.warnings
    assert len(bpa._CACHE) == 1


def test_cache_key_changes_with_stains_and_params():
    bpa.solve_origin(CASE, IMPACT)
    bpa.solve_origin(CASE, IMPACT, seed=1)
    moved = [s.model_copy(update={"widthMm": s.widthMm + 0.1}) if s.id == "st02" else s for s in CASE.stains]
    bpa.solve_origin(CASE.model_copy(update={"stains": moved}), IMPACT)
    assert len(bpa._CACHE) == 3


def test_result_validates_against_contract():
    from contracts import BpaResult, DripResult
    BpaResult.model_validate(bpa.solve_origin(CASE, IMPACT).model_dump())
    DripResult.model_validate(bpa.drip_direction(CASE, DRIPS).model_dump())
    assert not math.isnan(bpa.solve_origin(CASE, IMPACT).conditionNumber)
