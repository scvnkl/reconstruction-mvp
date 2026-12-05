"""Тесты контракта данных (задание 01): эталонные дела и примеры проходят, испорченные копии отклоняются."""
from __future__ import annotations

import copy
import json
from pathlib import Path

import pytest
from pydantic import TypeAdapter, ValidationError

from contracts import (
    Case,
    CaseView,
    Check,
    Hypothesis,
    claim_from_draft,
    clock_to_t,
    load_case,
    t_to_clock,
)
from contracts.models import Claim, ClaimDraft, Thread
from contracts.timeutil import NeedsClarification, TimeOutOfScene

ROOT = Path(__file__).resolve().parent.parent
LAB = ROOT / "cases" / "lab-305"
CLAIM = TypeAdapter(Claim)
DRAFT = TypeAdapter(ClaimDraft)


def raw(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


@pytest.fixture
def lab() -> dict:
    return raw(LAB / "case.json")


@pytest.fixture
def lab_case() -> Case:
    return load_case(LAB / "case.json")


def find(items: list[dict], item_id: str) -> dict:
    return next(x for x in items if x["id"] == item_id)


def rejects(data: dict, needle: str) -> None:
    with pytest.raises(ValidationError) as e:
        Case.model_validate(data)
    assert needle in str(e.value), str(e.value)


# --- эталонные данные проходят ------------------------------------------------


def test_lab305_loads(lab_case: Case) -> None:
    assert lab_case.schemaVersion == 2
    assert len(lab_case.stains) == 16 and len(lab_case.statements) == 3
    assert lab_case.place_ancestors("lab_desk") == ["lab_desk", "lab", "building"]


def test_v1_workshop_loads_with_defaults() -> None:
    case = load_case(ROOT / "examples" / "workshop.json")
    assert case.schemaVersion == 1
    assert {o.kind for o in case.objects} == {"item"}
    assert case.stains == [] and case.board.threads == [] and case.scene.mode == "primitives"
    assert case.sources[0].reliabilityWeight == 1.0


def test_roundtrip_keeps_values(lab: dict, lab_case: Case) -> None:
    dumped = lab_case.model_dump(by_alias=True, exclude_unset=True)
    again = Case.model_validate(dumped)
    assert again == lab_case
    assert dumped["board"]["threads"][0]["from"] == lab["board"]["threads"][0]["from"]


def test_fixture_claims_validate(lab_case: Case) -> None:
    from contracts.models import claim_ref_errors

    tests = raw(LAB / "fixtures" / "claims.json")["tests"]
    assert len(tests) == 10
    for t in tests:
        claim = CLAIM.validate_python(t["claim"])
        assert claim_ref_errors(lab_case, claim) == [], t["id"]


def test_acceptance_claims_validate() -> None:
    data = raw(ROOT / "examples" / "acceptance.json")
    workshop = load_case(ROOT / "examples" / "workshop.json")
    from contracts.models import claim_ref_errors

    for t in data["tests"]:
        claim = CLAIM.validate_python(t["claim"])
        assert claim_ref_errors(workshop, claim) == [], t["id"]


def test_fixture_hypotheses_and_checks_validate(lab_case: Case) -> None:
    from contracts.models import claim_ref_errors

    data = raw(LAB / "fixtures" / "hypotheses.json")
    hyps = [Hypothesis.model_validate(h) for h in data["hypotheses"]]
    checks = [Check.model_validate(c) for c in data["checks"]]
    assert [h.id for h in hyps] == ["H1", "H2", "H3"]
    assert [c.id for c in checks] == ["K1", "K2", "K3", "K4"]
    for h in hyps:
        for p in h.predictions:
            assert claim_ref_errors(lab_case, p.claim) == [], p.id


def test_caseview_serializes_aliases(lab_case: Case) -> None:
    view = CaseView(case=lab_case).model_dump(by_alias=True)
    assert "from" in view["case"]["board"]["threads"][0]
    assert "from_" not in json.dumps(view)


# --- испорченные копии отклоняются --------------------------------------------


def test_rejects_negative_height(lab: dict) -> None:
    find(lab["measures"], "m_window_gap")["valueMm"] = -120
    rejects(lab, "valueMm")


def test_rejects_negative_error(lab: dict) -> None:
    find(lab["measures"], "m_window_gap")["errorMm"] = -1
    rejects(lab, "errorMm")


def test_rejects_unknown_reference(lab: dict) -> None:
    lab["observations"][0]["objectId"] = "nobody"
    rejects(lab, "'nobody' не найден")


def test_rejects_duplicate_id(lab: dict) -> None:
    lab["samples"][0]["id"] = "mug"
    rejects(lab, "'mug' повторяется")


def test_rejects_overlapping_sibling_places(lab: dict) -> None:
    find(lab["places"], "lab_window")["rectMm"] = [1000, 0, 3200, 1200]  # залезает на lab_desk
    rejects(lab, "пересекаются")


def test_rejects_place_cycle(lab: dict) -> None:
    find(lab["places"], "building")["parentId"] = "lab"
    rejects(lab, "цикл")


def test_rejects_left_handed_surface(lab: dict) -> None:
    surf = find(lab["surfaces"], "wall_west")
    surf["right"] = [-x for x in surf["right"]]
    rejects(lab, "левый")


def test_rejects_non_orthogonal_surface(lab: dict) -> None:
    find(lab["surfaces"], "wall_west")["up"] = [0, 0.6, 0.8]
    rejects(lab, "ортогонален")


def test_rejects_stain_off_surface(lab: dict) -> None:
    find(lab["stains"], "st01")["positionMm"][0] = 15.0  # стена x = 0
    rejects(lab, "не лежит на поверхности")


def test_rejects_width_greater_than_length(lab: dict) -> None:
    st = find(lab["stains"], "st01")
    st["widthMm"], st["lengthMm"] = st["lengthMm"], st["widthMm"]
    rejects(lab, "ширина больше длины")


def test_rejects_time_outside_scene(lab: dict) -> None:
    lab["observations"][0]["t"] = lab["durationS"] + 1
    rejects(lab, "за пределами сцены")


def test_rejects_float_or_negative_time(lab: dict) -> None:
    lab["observations"][0]["t"] = 12.5
    rejects(lab, "t")
    lab["observations"][0]["t"] = -5
    rejects(lab, "t")


def test_accepts_unknown_time(lab: dict) -> None:
    lab["observations"][0]["t"] = None
    Case.model_validate(lab)


def test_rejects_bad_reliability(lab: dict) -> None:
    lab["sources"][0]["reliabilityWeight"] = 0
    rejects(lab, "reliabilityWeight")
    lab["sources"][0]["reliabilityWeight"] = 1.2
    rejects(lab, "reliabilityWeight")


def test_rejects_ai_thread_confirmed_without_person(lab: dict) -> None:
    lab["board"]["threads"].append(
        {"id": "th_ai", "from": "mug", "to": "smp_mug", "kind": "relates", "origin": "ai", "status": "confirmed"}
    )
    rejects(lab, "confirmedBy")
    lab["board"]["threads"][-1]["confirmedBy"] = "эксперт"
    Case.model_validate(lab)


def test_rejects_thread_to_nowhere(lab: dict) -> None:
    lab["board"]["threads"][0]["to"] = "ghost"
    rejects(lab, "'ghost' не найден")


def test_rejects_typo_field(lab: dict) -> None:
    lab["stains"][0]["widhtMm"] = 3
    rejects(lab, "widhtMm")


def test_rejects_measure_on_wrong_target(lab: dict) -> None:
    find(lab["measures"], "m_window_gap")["kind"] = "height"  # height бывает только у configs
    rejects(lab, "не найден в configs")


# --- утверждения ----------------------------------------------------------------


def test_claim_interval_order() -> None:
    with pytest.raises(ValidationError):
        CLAIM.validate_python({"kind": "throughout", "objectId": "a", "placeId": "b", "from": 10, "to": 5})


def test_claim_unknown_kind() -> None:
    with pytest.raises(ValidationError):
        CLAIM.validate_python({"kind": "teleport", "objectId": "a"})


def test_thread_ai_same_entity_forbidden() -> None:
    with pytest.raises(ValidationError):
        Thread.model_validate({"id": "x", "from": "a", "to": "b", "kind": "same_entity", "origin": "ai"})


def test_thread_algorithm_same_entity_only_proposed_until_human_confirms() -> None:
    base = {"id": "x", "from": "a", "to": "b", "kind": "same_entity", "origin": "algorithm"}
    assert Thread.model_validate({**base, "status": "proposed"}).status == "proposed"
    assert Thread.model_validate({**base, "status": "rejected"}).status == "rejected"
    with pytest.raises(ValidationError):
        Thread.model_validate({**base, "status": "confirmed"})
    ok = Thread.model_validate({**base, "status": "confirmed", "confirmedBy": "эксперт", "confirmedAt": "2026-12-04T10:00:00Z"})
    assert ok.confirmedBy == "эксперт"


# --- время ----------------------------------------------------------------------


def test_clock_conversions(lab_case: Case) -> None:
    assert clock_to_t(lab_case, "19:40") == 6000
    assert clock_to_t(lab_case, "18:00:00") == 0
    assert clock_to_t(lab_case, "21:10") == 11400
    assert t_to_clock(lab_case, 7920) == "20:12"
    assert t_to_clock(lab_case, 7925) == "20:12:05"
    with pytest.raises(TimeOutOfScene):
        clock_to_t(lab_case, "17:59")
    with pytest.raises(TimeOutOfScene):
        clock_to_t(lab_case, "23:01")
    with pytest.raises(ValueError):
        clock_to_t(lab_case, "7 вечера")


def test_scene_over_midnight(lab: dict) -> None:
    lab["startClock"] = "23:00:00"
    lab["durationS"] = 7200
    for o in lab["observations"]:
        o["t"] = min(o["t"], 7200)
    case = Case.model_validate(lab)
    assert clock_to_t(case, "00:30") == 5400
    assert t_to_clock(case, 5400) == "00:30"


def test_draft_to_claim(lab_case: Case) -> None:
    draft = DRAFT.validate_python(
        {"kind": "throughout", "objectId": "belov", "placeId": "outside", "from": "19:40", "to": None}
    )
    with pytest.raises(NeedsClarification) as e:
        claim_from_draft(lab_case, draft)
    assert e.value.fields == ["to"]
    draft = DRAFT.validate_python(
        {"kind": "throughout", "objectId": "belov", "placeId": "outside", "from": "19:40", "to": "21:20"}
    )
    claim = claim_from_draft(lab_case, draft)
    fixture = next(t for t in raw(LAB / "fixtures" / "claims.json")["tests"] if t["id"] == "C03")
    assert claim == CLAIM.validate_python(fixture["claim"])


# --- генерация схем ---------------------------------------------------------------


def test_exported_schema_is_fresh(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """Схемы в contracts/generated соответствуют моделям: после правки моделей запустите export."""
    import contracts.export as export

    monkeypatch.setattr(export, "OUT", tmp_path)
    export.main()
    committed = ROOT / "contracts" / "generated"
    for f in tmp_path.iterdir():
        assert (committed / f.name).read_text(encoding="utf-8") == f.read_text(encoding="utf-8"), (
            f"{f.name} устарел: выполните python -m contracts.export && (cd web && npm run gen:types)"
        )


@pytest.mark.parametrize("case_dir", sorted(p.parent for p in (ROOT / "cases").glob("*/case.json")), ids=lambda d: d.name)
def test_every_case_and_fixtures_validate(case_dir: Path) -> None:
    """Каждое учебное дело читается контрактом, а ссылки эталонов указывают на его записи (задание 11)."""
    from contracts.models import claim_ref_errors

    case = load_case(case_dir / "case.json")
    claims = case_dir / "fixtures" / "claims.json"
    if claims.is_file():
        for t in raw(claims)["tests"]:
            assert claim_ref_errors(case, CLAIM.validate_python(t["claim"])) == [], t["id"]
    hyps = case_dir / "fixtures" / "hypotheses.json"
    if hyps.is_file():
        for h in raw(hyps)["hypotheses"]:
            for p in h["predictions"]:
                assert claim_ref_errors(case, CLAIM.validate_python(p["claim"])) == [], p["id"]


# --- задание 21: мебель из скана -------------------------------------------------


def test_scanned_furniture_fields(lab: dict) -> None:
    f = lab["furniture"][0]
    f.update(yawDeg=-37.5, color="#8a5a3c", scan={"category": "table", "confidence": "medium"})
    case = Case.model_validate(lab)
    got = case.furniture[0]
    assert (got.yawDeg, got.color, got.scan.category, got.scan.confidence) == (-37.5, "#8a5a3c", "table", "medium")
    # без новых полей — значения по умолчанию, старые дела не меняются
    assert Case.model_validate(raw(LAB / "case.json")).furniture[0].yawDeg == 0


@pytest.mark.parametrize("patch", [{"yawDeg": 200}, {"color": "red"}, {"color": "#12345"},
                                   {"scan": {"category": "table", "confidence": "sure"}}])
def test_rejects_bad_scanned_furniture(lab: dict, patch: dict) -> None:
    lab["furniture"][0].update(patch)
    with pytest.raises(ValidationError):
        Case.model_validate(lab)


def test_floor_contour(lab: dict) -> None:
    w, d = lab["roomMm"]["width"], lab["roomMm"]["depth"]
    lab["floorMm"] = [[0, 0], [w, 0], [w, d / 2], [w / 2, d / 2], [w / 2, d], [0, d]]
    assert len(Case.model_validate(lab).floorMm) == 6
    lab["floorMm"][2] = [w + 500, d / 2]
    with pytest.raises(ValidationError, match="вне комнаты"):
        Case.model_validate(lab)
    lab["floorMm"] = [[0, 0], [w, 0]]
    with pytest.raises(ValidationError, match="не меньше трёх"):
        Case.model_validate(lab)
