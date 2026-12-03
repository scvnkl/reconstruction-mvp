"""Эталон ACH, веса источников и диагностичность дальнейших проверок."""
import pytest

from backend.rules import ach
from backend.rules.next_checks import rank_checks
from contracts import Case, Check, Hypothesis, Result, load_case
from test_verifier import CASE_DIRS, LAB, ReferenceExperts, read, transform

HYP_DIRS = [d for d in CASE_DIRS if (d / "fixtures/hypotheses.json").is_file()]


@pytest.mark.parametrize("case_dir", HYP_DIRS, ids=[d.name for d in HYP_DIRS])
@pytest.mark.parametrize("rename,dx", [(False, 0), (True, 0), (False, 1000), (True, 1000)])
def test_hypotheses_fixture(case_dir, rename, dx):
    raw, fixture = transform([read(case_dir / "case.json"), read(case_dir / "fixtures/hypotheses.json")], rename, dx)
    case = Case.model_validate(raw)
    hypotheses = [Hypothesis.model_validate(h) for h in fixture["hypotheses"]]
    expected = fixture["expected"]
    matrix = ach.build_matrix(case, hypotheses, ReferenceExperts(case))
    assert matrix.ranking == expected["ranking"]
    assert not matrix.tie
    for row in matrix.rows:
        values = expected["ach"][row.hypothesisId]
        assert (row.score, row.inconsistent) == (values["score"], values["inconsistent"])
        assert {cell.predictionId: cell.mark for cell in row.cells} == values["cells"]
    checks = [Check.model_validate(c) for c in fixture["checks"]]
    ranked = rank_checks(hypotheses, checks)
    assert [r.checkId for r in ranked] == expected["checksOrder"]
    for r in ranked:
        assert len(r.pairs) == r.diagnosticity == expected["checksDiagnosticity"][r.checkId]


def test_minimum_weight_and_tie(monkeypatch):
    case = load_case(LAB / "case.json")
    first, second = case.sources[:2]
    first.reliabilityWeight, second.reliabilityWeight = 1, .5
    results = {"with_sources": Result(status="clearance_available", reason="замер", sourceIds=[first.id, second.id]),
               "no_sources": Result(status="supported", reason="эталон"),
               "conflict": Result(status="source_conflict", reason="конфликт")}
    monkeypatch.setattr(ach, "check_claim", lambda case, claim, ctx: results[claim.placeId])
    def version(name, keys):
        return Hypothesis(id=name, title=name, predictions=[
            dict(id=f"{name}-{i}", expect=False, claim=dict(kind="at", objectId="o", placeId=k, t=0))
            for i, k in enumerate(keys)])
    matrix = ach.build_matrix(case, [version("a", ["with_sources", "with_sources"]),
                                     version("b", ["no_sources", "conflict"])])
    assert matrix.tie and matrix.ranking == ["b", "a"]
    assert [(c.mark, c.weight) for row in matrix.rows for c in row.cells] == [
        ("I", .5), ("I", .5), ("I", 1), ("?", 0)]


def test_null_pairs_and_stable_order():
    hypotheses = [Hypothesis(id=k, title=k) for k in "abc"]
    checks = [Check(id=k, label=k, options=["да", "нет"], outcomes={"a": 0, "b": 1, "c": None}) for k in "zy"]
    result = rank_checks(hypotheses, checks)
    assert [r.checkId for r in result] == ["z", "y"]
    assert all(r.pairs == [["a", "b"]] for r in result)
