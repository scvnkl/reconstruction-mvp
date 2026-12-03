"""Приёмка правил, объясняющих источников и независимости от системы координат."""
from copy import deepcopy
import json
from math import cos, radians, sin
from pathlib import Path
from types import SimpleNamespace

import pytest
from pydantic import TypeAdapter

from backend.rules.verifier import check_claim
from contracts import BpaResult, Case, Claim, DripResult, PresumptiveResult, load_case
from tools import bpa_reference

ROOT = Path(__file__).resolve().parents[1]
LAB = ROOT / "cases/lab-305"
EXAMPLES = ROOT / "examples"
CLAIM = TypeAdapter(Claim)


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


LAB_TESTS = read(LAB / "fixtures/claims.json")["tests"]
# Все учебные дела с эталонами: правила не должны быть подогнаны под первое дело (задание 11).
CASE_DIRS = sorted(p.parents[1] for p in (ROOT / "cases").glob("*/fixtures/claims.json"))
CASE_TESTS = [(d, t) for d in CASE_DIRS for t in read(d / "fixtures/claims.json")["tests"]]
WORKSHOP_TESTS = read(EXAMPLES / "acceptance.json")["tests"]


def assert_expected(result, expected):
    assert result.status == expected["status"]
    assert set(result.sourceIds) == set(expected["sourceIds"])
    assert len(result.sourceIds) == len(set(result.sourceIds))
    assert result.reason
    if "gapMm" in expected:
        assert result.details["gapMm"] == expected["gapMm"]
    else:
        assert "gapMm" not in result.details


def apply_example(case, example):
    for operation in ("replace", "append"):
        for pointer, value in example.get(operation, {}).items():
            node = case
            parts = [key.replace("~1", "/").replace("~0", "~") for key in pointer[1:].split("/")]
            for key in parts[:-1]:
                node = node[int(key) if isinstance(node, list) else key]
            key = int(parts[-1]) if isinstance(node, list) else parts[-1]
            if operation == "replace":
                node[key] = deepcopy(value)
            else:
                node[key].append(deepcopy(value))


@pytest.mark.parametrize("example", WORKSHOP_TESTS, ids=lambda item: item["id"])
def test_workshop(example):
    data = read(EXAMPLES / "workshop.json")
    apply_example(data, example)
    result = check_claim(Case.model_validate(data), CLAIM.validate_python(example["claim"]))
    assert_expected(result, example["expected"])


@pytest.mark.parametrize("case_dir,example", CASE_TESTS, ids=[f"{d.name}-{t['id']}" for d, t in CASE_TESTS])
def test_lab_claim(case_dir, example):
    result = check_claim(load_case(case_dir / "case.json"), CLAIM.validate_python(example["claim"]))
    assert_expected(result, example["expected"])


@pytest.mark.parametrize("kind", ["at", "throughout"])
def test_all_coarser_sources(kind):
    case = load_case(LAB / "case.json")
    base = case.observations[0].model_copy(update={"placeId": "building"})
    copies = [base.model_copy(update={"id": f"copy-{i}", "sourceId": s.id}) for i, s in enumerate(case.sources[:4])]
    copies[2].reviewed = False
    copies[3].t = None
    case.observations = copies
    period = {"t": base.t} if kind == "at" else {"from": base.t, "to": base.t + 10}
    claim = CLAIM.validate_python(dict(kind=kind, objectId=base.objectId, placeId="lab", **period))
    result = check_claim(case, claim)
    assert_expected(result, {"status": "unknown", "sourceIds": [r.sourceId for r in copies[:2]]})
    assert "„здание НИИ“" in result.reason and "точнее не известно" in result.reason


def test_ambiguous_measurements():
    case = load_case(EXAMPLES / "workshop.json")
    load, opening, unrelated = case.measures
    extra = opening.model_copy(update={"id": "repeat", "sourceId": "frame08"})
    ignored = opening.model_copy(update={"id": "draft", "sourceId": "frame15", "reviewed": False})
    case.measures.extend((extra, ignored))
    claim = CLAIM.validate_python(WORKSHOP_TESTS[9]["claim"])
    result = check_claim(case, claim)
    assert_expected(result, {"status": "unknown", "sourceIds": [load.sourceId, opening.sourceId, extra.sourceId]})
    assert set(result.details["conflictingMeasureIds"]) == {opening.id, extra.id}


class ReferenceExperts:
    """Адаптер эталонного расчёта 02 и фиксированного ответа пробы для тестового контекста."""
    def __init__(self, case):
        self.case = case
        self.surfaces = {s.id: s.model_dump() for s in case.surfaces}

    def _stains(self, pattern_id):
        return [s.model_dump() for s in self.case.stains if s.patternId == pattern_id and s.reviewed]

    def bpa(self, pattern_id):
        data = bpa_reference.solve_origin(self._stains(pattern_id), self.surfaces)
        return BpaResult(patternId=pattern_id, **data)

    def drip(self, pattern_id):
        data = bpa_reference.drip_direction(self._stains(pattern_id), self.surfaces)
        return DripResult(patternId=pattern_id, **data)

    def presumptive(self, sample_id, test):
        labs = [r for r in self.case.labResults if r.method == "presumptive" and r.reviewed
                and r.test == test and r.sampleId == sample_id]
        assert len(labs) == 1
        return PresumptiveResult(sampleId=sample_id, test=test, result=labs[0].result, labResultIds=[labs[0].id])


def transform(data, rename, dx):
    """Переименовать определения и ссылки, перенести точки и границы, сохраняя размеры и векторы."""
    ids = {}

    def collect(value):
        if isinstance(value, dict):
            if "id" in value:
                ids.setdefault(value["id"], f"key-{len(ids)}")
            for child in value.values():
                collect(child)
        elif isinstance(value, list):
            for child in value:
                collect(child)

    if rename:
        collect(data)

    indexed_by_id = {"outcomes", "ach", "cells", "checksDiagnosticity"}
    reference_fields = {"id", "from", "to", "ranking", "checksOrder"}

    def visit(value, key=""):
        if isinstance(value, str):
            if key in reference_fields or key.endswith(("Id", "Ids")):
                return ids.get(value, value)
            return value
        if isinstance(value, dict):
            return {(ids.get(k, k) if key in indexed_by_id else k): visit(v, k) for k, v in value.items()}
        if isinstance(value, list):
            if key in ("rectMm", "positionMm", "pointMm", "originMm", "minMm", "maxMm", "anchorMm", "roomMm"):
                coords = value.copy()
                coords[0] += dx
                if key == "rectMm":
                    coords[2] += dx
                return coords
            return [visit(v, key) for v in value]
        return value

    return visit(data)


@pytest.mark.parametrize("rename,dx", [(True, 0), (False, 1000), (True, 1000)])
def test_transformed_claims(rename, dx):
    pairs = [(d / "case.json", read(d / "fixtures/claims.json")["tests"]) for d in CASE_DIRS]
    for path, examples in [*pairs, (EXAMPLES / "workshop.json", WORKSHOP_TESTS)]:
        for example in examples:
            raw = read(path)
            apply_example(raw, example)
            case, claim, expected = transform([raw, example["claim"], example["expected"]], rename, dx)
            assert_expected(check_claim(Case.model_validate(case), CLAIM.validate_python(claim)), expected)


@pytest.mark.parametrize("score,status", [(None, "unknown"), (.499, "contradicted"), (.5, "unknown"),
                                          (.849, "unknown"), (.85, "supported")])
def test_spectrum_boundaries(score, status):
    case = load_case(LAB / "case.json")
    lab = next(r for r in case.labResults if r.method == "gcms")
    claim = CLAIM.validate_python(dict(kind="substance_present", sampleId=lab.sampleId, substanceId="target"))
    ctx = SimpleNamespace(substance_score=lambda *_: score)
    assert_expected(check_claim(case, claim, ctx), {"status": status, "sourceIds": [lab.sourceId]})
    lab.reviewed = False
    assert_expected(check_claim(case, claim, ctx), {"status": "unknown", "sourceIds": []})


@pytest.mark.parametrize("r,angle,status", [(.7, 30, "supported"), (.699, 0, "unknown"),
                                           (.7, 31, "unknown"), (.7, 90, "contradicted")])
def test_drip_boundaries(r, angle, status):
    case = load_case(LAB / "case.json")
    start, end = [p for p in case.places if p.pointMm][:2]
    start.rectMm, end.rectMm = [0, 0, 2, 2], [2, 0, 4, 2]
    pattern = next(p for p in case.patterns if p.kind == "drip_trail")
    data = ReferenceExperts(case).drip(pattern.id)
    data.directionXZ = [cos(radians(angle)), sin(radians(angle))]
    data.resultantLength = r
    claim = CLAIM.validate_python(dict(kind="drip_direction", patternId=pattern.id, fromPlaceId=start.id, toPlaceId=end.id))
    result = check_claim(case, claim, SimpleNamespace(drip=lambda _: data))
    assert result.status == status and result.details["angleDeg"] == pytest.approx(angle)


def test_origin_partial_overlap_and_unreliable_fit():
    case = load_case(LAB / "case.json")
    pattern = next(p for p in case.patterns if p.kind == "impact")
    data = ReferenceExperts(case).bpa(pattern.id)
    upper = data.heightRangeMm[1]
    claim = CLAIM.validate_python(dict(kind="blood_origin", patternId=pattern.id, heightMm=[upper, upper + 10]))
    ctx = SimpleNamespace(bpa=lambda _: data)
    assert check_claim(case, claim, ctx).status == "unknown"
    claim.heightMm = data.heightRangeMm
    assert check_claim(case, claim, ctx).status == "supported"
    data.conditionNumber = 1e8
    assert check_claim(case, claim, ctx).status == "unknown"


def test_conflicting_preliminary_tests():
    case = load_case(LAB / "case.json")
    first = next(r for r in case.labResults if r.method == "presumptive")
    second = first.model_copy(update={"id": "repeat", "sourceId": case.sources[0].id, "result": "negative"})
    case.labResults.append(second)
    data = PresumptiveResult(sampleId=first.sampleId, test=first.test, result="conflict",
                             labResultIds=[first.id, second.id])
    claim = CLAIM.validate_python(dict(kind="presumptive_test", sampleId=first.sampleId, test=first.test))
    result = check_claim(case, claim, SimpleNamespace(presumptive=lambda *_: data))
    assert_expected(result, {"status": "source_conflict", "sourceIds": [first.sourceId, second.sourceId]})


def test_conflict_in_descendants_has_priority_over_common_ancestor():
    case = load_case(LAB / "case.json")
    first = case.observations[0].model_copy(update={"placeId": "lobby"})
    second = first.model_copy(update={"id": "another", "placeId": "lab", "sourceId": case.sources[1].id})
    case.observations = [first, second]
    for kind, period in [("at", {"t": first.t}), ("throughout", {"from": first.t, "to": first.t})]:
        claim = CLAIM.validate_python(dict(kind=kind, objectId=first.objectId, placeId="building", **period))
        assert_expected(check_claim(case, claim), {
            "status": "source_conflict", "sourceIds": [first.sourceId, second.sourceId]})


def test_only_exit_record_leaves_no_entry_unknown():
    case = load_case(LAB / "case.json")
    case.observations = [r for r in case.observations if r.direction == "out"]
    claim = CLAIM.validate_python(LAB_TESTS[4]["claim"])
    assert_expected(check_claim(case, claim), {"status": "unknown", "sourceIds": []})


def test_incompatible_dimensions_explain_unknown():
    case = load_case(EXAMPLES / "workshop.json")
    case.measures[1].kind = "clear_size"
    claim = CLAIM.validate_python(WORKSHOP_TESTS[9]["claim"])
    assert_expected(check_claim(case, claim),
                    {"status": "unknown", "sourceIds": [m.sourceId for m in case.measures[:2]]})
