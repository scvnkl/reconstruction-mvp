import json

import pytest

from backend.config import ROOT
from backend.experts.chem import match_spectrum, presumptive, substance_score
from backend.experts.spectra import load_library, search
from contracts import load_case
from tools.make_sample_spectrum import make_sample


@pytest.fixture
def case():
    return load_case(ROOT / "cases/lab-305/case.json")


def test_library_is_measured_and_attributed():
    library = load_library()
    assert len({r["id"] for r in library}) == len(library) == 20
    assert all(r["recordId"] in r["source"] and r["authors"] and r["license"] for r in library)
    assert all("EI" in r["instrumentType"] and not r["synthetic"] for r in library)


def test_reference_mixture(case):
    asset = json.loads((ROOT / "cases/lab-305/spectra/smp_mug.json").read_text())
    assert asset == make_sample(5)
    result = match_spectrum(case, "smp_mug")
    assert result.labResultId == "lr_mug_gcms"
    assert result.libraryNote.startswith("Учебный спектр образца")
    best, second, third = result.hits
    assert best.substanceId == "diphenhydramine" and best.score >= 0.85
    assert best.score >= second.score >= third.score
    assert substance_score(case, "smp_mug", best.substanceId) == best.score
    assert substance_score(case, "smp_mug", "vanillin") is not None
    assert substance_score(case, "smp_mug", "unknown") is None


def test_search_bins_and_symmetric_normalization():
    library = [{"id": "a", "name": "А", "peaks": [[81, 3], [95, 4]]},
               {"id": "b", "name": "Б", "peaks": [[200, 1]]}]
    a, b = search([[80.5, 2], [81.1, 4], [95, 8]], library)
    assert a.score == pytest.approx(1) and a.verdict == "match"
    assert b.score == 0 and b.verdict == "not_detected"


@pytest.mark.parametrize("peaks", [[], [[0, 100]], [[5, 0]], [[5, -1]], [[5, float("nan")]]])
def test_bad_input(peaks):
    with pytest.raises(ValueError):
        search(peaks, load_library())


def test_review_and_absent_asset(case, monkeypatch, tmp_path):
    gcms = next(r for r in case.labResults if r.method == "gcms")
    monkeypatch.setenv("NIT_CASES_DIR", str(tmp_path))
    result = match_spectrum(case, gcms.sampleId)
    assert result.hits == [] and result.labResultId == gcms.id
    assert substance_score(case, gcms.sampleId, "caffeine") is None
    gcms.reviewed = False
    assert match_spectrum(case, gcms.sampleId).labResultId is None


def test_ambiguous_measurements_and_paths(case):
    gcms = next(r for r in case.labResults if r.method == "gcms")
    case.labResults.append(gcms.model_copy(update={"id": "repeat"}))
    assert "Несколько" in match_spectrum(case, gcms.sampleId).libraryNote
    case.labResults.pop()
    gcms.spectrumAsset = "../truth/results.json"
    with pytest.raises(ValueError, match="каталоге"):
        match_spectrum(case, gcms.sampleId)


def test_presumptive_statuses(case):
    km = next(r for r in case.labResults if r.method == "presumptive")
    initial = presumptive(case, km.sampleId, km.test)
    assert initial.result == "positive" and "предварительн" in initial.meaning
    assert initial.falsePositives and initial.confirmWith and initial.labResultIds == [km.id]
    other = km.model_copy(update={"id": "repeat", "result": "negative", "reviewed": False})
    case.labResults.append(other)
    assert presumptive(case, km.sampleId, km.test).result == "positive"
    other.reviewed = True
    mixed = presumptive(case, km.sampleId, km.test)
    assert mixed.result == "conflict" and mixed.labResultIds == [km.id, other.id]
    km.reviewed = False
    assert presumptive(case, km.sampleId, km.test).result == "negative"
    other.result = "inconclusive"
    assert presumptive(case, km.sampleId, km.test).result == "inconclusive"
    assert presumptive(case, km.sampleId, "luminol").result == "none"
