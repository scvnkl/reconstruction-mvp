"""Физика падений и проверки правдоподобия версий (задание 14): модели тела, оба учебных дела, эталон для сцены."""
from __future__ import annotations

import json
import math
import subprocess
import sys
from pathlib import Path

import pytest

from backend.experts import physics as ph
from backend.rules.events import build_report, origins_of, plan_event, reach_fit
from contracts import Hypothesis, load_case

ROOT = Path(__file__).resolve().parent.parent


def fixture_hyps(case_id: str) -> list[Hypothesis]:
    raw = json.loads((ROOT / "cases" / case_id / "fixtures" / "hypotheses.json").read_text(encoding="utf-8"))
    return [Hypothesis.model_validate(h) for h in raw["hypotheses"]]


@pytest.fixture(scope="module")
def lab():
    return load_case(ROOT / "cases" / "lab-305" / "case.json")


@pytest.fixture(scope="module")
def stairs():
    return load_case(ROOT / "cases" / "stairs-02" / "case.json")


@pytest.fixture(scope="module")
def lab_report(lab):
    return {p.hypothesisId: p for p in build_report(lab, fixture_hyps("lab-305")).plans}


@pytest.fixture(scope="module")
def stairs_report(stairs):
    return {p.hypothesisId: p for p in build_report(stairs, fixture_hyps("stairs-02")).plans}


def checks(plan) -> dict[str, str]:
    return {c.id: c.status for c in plan.checks}


# ---------------------------------------------------------------------------
# Модели тела
# ---------------------------------------------------------------------------

def test_swing_conserves_energy():
    d, rg = ph.BODY.com, ph.BODY.rg
    sw = ph.swing(d=d, rg=rg, reach=ph.BODY.head, theta0=0.05, omega0=1.0)
    k = ph.G * d / (d * d + rg * rg)
    expected = 1.0 + 2 * k * (math.cos(0.05) - math.cos(sw.theta_end))
    assert sw.contact and sw.omega_end ** 2 == pytest.approx(expected, rel=1e-6)
    # голова у пола: центр на радиус головы выше
    assert ph.BODY.head * math.cos(sw.theta_end) == pytest.approx(ph.HEAD_R, abs=0.01)


def test_curve_is_monotonic_and_accelerating():
    sw = ph.swing(d=ph.BODY.com, rg=ph.BODY.rg, reach=ph.BODY.head, theta0=0.05, omega0=0.5)
    c = sw.progress()
    assert len(c) == ph.CURVE_POINTS and c[0] == 0 and c[-1] == 1
    assert all(b >= a for a, b in zip(c, c[1:]))
    # падение ускоряется: вторая половина времени — больше половины поворота
    assert c[10] < 0.5


def test_fall_mechanisms_have_realistic_orders_of_magnitude():
    trip = ph.fall_model("trip")
    slip = ph.fall_model("slip")
    ladder = ph.fall_model("fall_from_height", support_mm=600)
    collapse = ph.fall_model("collapse")
    # от потери равновесия до удара головой — доли секунды
    for m in (trip, slip, collapse):
        assert 0.5 < m.duration < 1.1, (m.mechanism, m.duration)
    # голова встречает пол со скоростью нескольких метров в секунду
    assert 6 < trip.head_speed < 8 and 4 < slip.head_speed < 6.5
    # таз при поскальзывании падает почти свободно: v = √(2·g·0,8 м)
    assert slip.numbers["hipSpeedMs"] == pytest.approx(math.sqrt(2 * ph.G * 0.8), rel=1e-6)
    # споткнулся — голова в длине тела от ступни; поскользнулся — ближе (сначала садится)
    assert 1.5 < trip.reach < 1.8 and 0.8 < slip.reach < 1.1
    # со стремянки: фазы по порядку, удар о пол жёстче, чем при падении с места на ягодицы
    assert [p.kind for p in ladder.phases] == ["climb", "reach", "lose_balance", "flight", "whip"]
    assert ladder.numbers["landSpeedMs"] > slip.numbers["hipSpeedMs"]
    assert ladder.reach_range[0] < ladder.reach < ladder.reach_range[1] < 2.0


def test_stairs_make_falls_longer_and_harder():
    flat = ph.fall_model("push")
    down = ph.fall_model("push", rise_mm=150, run_mm=300, depth_mm=1050)
    assert down.head_drop > flat.head_drop and down.head_speed > flat.head_speed
    fwd = ph.fall_model("misstep", rise_mm=150, run_mm=300, depth_mm=900, backward=False)
    back = ph.fall_model("misstep", rise_mm=150, run_mm=300, depth_mm=450, backward=True)
    # назад корпус встречает ступени выше раньше, чем пол: поворот короче, удар мягче, чем лицом вниз по маршу
    back_fall = {p.kind: p.duration for p in back.phases}["back_fall"]
    assert back_fall < {p.kind: p.duration for p in ph.fall_model("slip").phases}["back_fall"]
    assert fwd.head_speed > back.head_speed
    # потом съезжает на спине по мокрым ступеням: не останавливается, пока не доедет
    assert back.phases[-1].kind == "slide" and back.numbers["slideMm"] == pytest.approx(ph.SLIDE_STEPS * 300)
    # удар, после которого кровь, — в конце съезда: скорость в конце и падение затылка с ребра ступени (150 мм);
    # первый удар о ступени выше сильнее, его скорость остаётся в числах
    end = back.numbers["slideEndSpeedMs"]
    assert end > 0
    assert back.head_speed == pytest.approx(math.hypot(end, math.sqrt(2 * ph.G * 0.15)))
    assert back.numbers["firstHeadSpeedMs"] > back.head_speed
    assert any("Первый удар затылком" in n for n in back.notes)


def test_slide_end_speed():
    # по ровному без трения скорость сохраняется; с трением на пологом спуске — падает до остановки
    assert ph.slide(2.0, 0.0, 0.0, 1.0).v_end == pytest.approx(2.0)
    stop = ph.slide(1.0, 0.0, 0.5, 10.0)
    assert stop.stops and stop.v_end == 0.0
    # по мокрым ступеням (уклон 0,46 рад, μ 0,45) тело тормозит, но доезжает: v² = v0² − 2·a·s
    a = ph.G * (ph.WET_STAIRS_MU * math.cos(0.4636) - math.sin(0.4636))
    run = ph.slide(1.2, 0.4636, ph.WET_STAIRS_MU, 1.0)
    assert not run.stops and run.v_end == pytest.approx(math.sqrt(1.2**2 - 2 * a * 1.0), rel=1e-6)


def test_slide_and_drag():
    stairs = math.atan2(150, 300)
    # по маршу 1:2 с эффективным трением 0,55 тело доезжает до конца
    assert not ph.slide(1.5, stairs, ph.STAIRS_MU, 1.5).stops
    # по ровному полу останавливается через v²/(2μg)
    s = ph.slide(2.0, 0.0, 0.4, 5.0)
    assert s.stops and s.distance == pytest.approx(4.0 / (2 * 0.4 * ph.G))
    d = ph.drag(2800, "parquet")
    assert d.force == pytest.approx(0.40 * 0.65 * 75 * ph.G) and d.feasible and d.pulls == 4


def test_models_are_deterministic():
    a = ph.fall_model("fall_from_height", support_mm=600)
    b = ph.fall_model("fall_from_height", support_mm=600)
    assert a == b


# ---------------------------------------------------------------------------
# Версии учебных дел
# ---------------------------------------------------------------------------

def test_lab_ladder_fall_contradicts_evidence(lab_report):
    h1 = lab_report["H1"]
    assert h1.mechanism == "fall_from_height" and not h1.explicit
    assert h1.causeId == "ladder_lying" and h1.supportMm == pytest.approx(600)
    assert checks(h1) == {"head_height": "contradicted", "fall_cause": "supported", "reach": "contradicted",
                          "transport": "supported"}
    head = next(c for c in h1.checks if c.id == "head_height")
    # противоречие — по уликам (расчёт брызг), а не по словам версии
    assert head.basis == "evidence" and head.sourceIds == ["pat_wall_impact"] and "сидящего" in head.reason
    reach = next(c for c in h1.checks if c.id == "reach")
    assert reach.numbers["distanceMm"] > reach.numbers["reachMaxMm"] + 1000
    assert h1.verdict == "inconsistent"


def test_lab_strike_at_desk_with_drag_is_consistent(lab_report):
    h2 = lab_report["H2"]
    assert h2.mechanism == "strike_sitting" and h2.attackerId == "belov" and h2.weaponId == "stand"
    assert h2.headFromEvidence and checks(h2) == {"head_height": "supported", "reach": "supported", "transport": "supported"}
    assert h2.dragS and h2.dragForceN and h2.dragForceN < ph.DRAG_FORCE_MAX and h2.blows == 2
    # после второго удара валится на стол: голова опускается до столешницы
    assert [p.kind for p in h2.phases] == ["slump"] and h2.params["deskTopMm"] == 750
    assert h2.params["slumpEndRad"] > h2.params["slumpStartRad"]
    assert h2.verdict == "consistent"


def test_lab_intruder_does_not_explain_how_body_moved(lab_report):
    h3 = lab_report["H3"]
    assert h3.mechanism == "strike_sitting" and h3.viaOpeningId == "window_tilt" and h3.attackerId is None
    t = next(c for c in h3.checks if c.id == "transport")
    assert t.status == "unknown" and "перетащили" in t.reason
    assert h3.verdict == "gaps"


def test_stairs_accident_is_backward_slip_on_steps(stairs_report):
    h1 = stairs_report["H1"]
    assert h1.mechanism == "misstep" and h1.backward is True and h1.headFromEvidence
    assert h1.riseMm == 150 and h1.runMm == 300
    assert [p.kind for p in h1.phases] == ["slip", "sit_drop", "back_fall", "slide"]
    assert h1.verdict == "consistent"


def test_stairs_push_is_physically_possible_but_physics_does_not_decide(stairs_report):
    """Толчок на пролёте физика не опровергает: голова могла долететь до нижних ступеней.
    Версию H2 опровергают наблюдения и зона брызг — это работа матрицы, а не физики."""
    h2 = stairs_report["H2"]
    assert h2.mechanism == "push" and h2.attackerId == "kim" and h2.backward is False
    assert all(c.status == "supported" for c in h2.checks)
    t = next(c for c in h2.checks if c.id == "transport")
    assert "скатывается" in t.reason and h2.slideS


def test_reach_compares_the_whole_support_zone():
    # голова падает в 1,9–2,25 м от опоры; опора — место 0,7…3,0 м от точки удара: достаёт из дальней части
    assert reach_fit(740, 3000, (1910, 2250)) == "zone"
    assert reach_fit(2000, 3000, (1910, 2250)) == "fits"
    # даже ближний край дальше досягаемости (стремянка в 3 м, голова не дальше 1,6 м) — противоречие
    assert reach_fit(3110, 4000, (1200, 1570)) == "too_far"
    # даже дальний угол ближе, чем голова оказывается при таком падении, — тоже противоречие
    assert reach_fit(100, 900, (1910, 2250)) == "too_near"
    # допуск 0,2 м в обе стороны
    assert reach_fit(1720, 1800, (1910, 2250)) == "fits" and reach_fit(2440, 3000, (1910, 2250)) == "fits"
    assert reach_fit(1700, 1800, (1910, 2250)) == "zone" and reach_fit(2460, 3000, (1910, 2250)) == "too_far"


def test_reach_text_matches_its_numbers(stairs_report):
    r = next(c for c in stairs_report["H2"].checks if c.id == "reach")
    n = r.numbers
    assert n["distanceMm"] < n["reachMinMm"] <= n["distanceMaxMm"]
    assert "смотря где именно стоял" in r.reason and "в дальней части" in r.reason


def test_explicit_mechanism_is_checked_against_scene(lab):
    origins = origins_of(lab)
    h1 = fixture_hyps("lab-305")[0]
    misstep = plan_event(lab, h1.model_copy(update={"mechanism": "misstep"}), origins)
    assert misstep.explicit and checks(misstep)["fall_cause"] == "contradicted"
    slip = plan_event(lab, h1.model_copy(update={"mechanism": "slip"}), origins)
    assert checks(slip)["fall_cause"] == "unknown" and "паркет" in slip.checks[1].reason


def test_hypothesis_without_impact_is_a_gap(lab):
    h = Hypothesis(id="H9", title="без места удара")
    p = plan_event(lab, h, origins_of(lab))
    assert p.mechanism is None and p.checks == [] and p.verdict == "gaps"


def test_facts_from_evidence_alone(lab, stairs):
    lab_fact = build_report(lab, []).facts[0]
    assert lab_fact.compatible == ["strike_sitting"]
    st = build_report(stairs, []).facts[0]
    assert {"misstep", "slip", "trip", "push"} <= set(st.compatible) and "strike_sitting" not in st.compatible


def test_scene_fixture_is_up_to_date():
    r = subprocess.run([sys.executable, str(ROOT / "tools" / "physics_fixture.py"), "--check"], capture_output=True, text=True)
    assert r.returncode == 0, r.stdout + r.stderr


def test_version_silent_about_place_gets_scene_place_from_evidence_but_is_judged_by_its_words(lab):
    """ИИ часто называет механизм, но не место удара. Сцене место нужно: сервер берёт его по расчёту брызг
    и пишет об этом. Проверки при этом те же, что без места: молчание версии ничего не доказывает."""
    origins = origins_of(lab)
    h = Hypothesis(id="H9", title="удар сидящему", origin="ai", mechanism="strike_sitting")
    p = plan_event(lab, h, origins)
    assert p.impactPlaceId == "lab_desk" and p.headFromEvidence and p.headMm is not None
    assert "по расчёту брызг pat_wall_impact" in p.notes[0]
    bare = plan_event(lab, h, {})          # без расчёта брызг места нет — как раньше
    assert bare.impactPlaceId is None
    assert [c.id for c in p.checks] == [c.id for c in plan_event(lab, h, origins).checks]
    assert all(c.basis == "evidence" for c in p.checks if c.id == "head_height")
