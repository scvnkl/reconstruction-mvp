"""Сверка версии криминалиста с уликами (задание 14): вывод алгоритма и детектив в два этапа.

Этап А — версии только по уликам: версий криминалиста модель не видит. Этап Б — сверка: версия, улики и вывод
алгоритма приходят модели отдельными блоками, а страж не даёт ей смягчить вывод алгоритма.
"""
from __future__ import annotations

import json
from pathlib import Path

import pytest

from backend.agents.context import build_context
from backend.agents.detective_agent import propose_hypotheses
from backend.agents.llm import LlmUnavailable
from backend.agents.review_agent import review_version
from backend.api.analysis import version_reviews
from backend.api.names import Names
from backend.rules.events import build_report
from contracts import CaseState, Hypothesis, load_case
from llm_fakes import ScriptedTransport, make_runtime

ROOT = Path(__file__).resolve().parent.parent
CASES = ("lab-305", "stairs-02")


def fixture(case_id: str) -> dict:
    return json.loads((ROOT / "cases" / case_id / "fixtures" / "hypotheses.json").read_text(encoding="utf-8"))


def versions(case_id: str) -> list[Hypothesis]:
    return [Hypothesis.model_validate(h) for h in fixture(case_id)["hypotheses"]]


def evidence(case) -> dict:
    facts = [{"patternId": f.patternId, "text": f.text, "aboveSupportMm": f.aboveSupportMm, "compatible": f.compatible}
             for f in build_report(case, []).facts]
    return build_context(case, None, [], depth=2, include_rest=True, results=[], contradictions=[], physics=facts)


# --- вывод алгоритма ------------------------------------------------------------------------------


@pytest.mark.parametrize("case_id", CASES)
def test_server_verdict_matches_fixture(case_id):
    case = load_case(ROOT / "cases" / case_id / "case.json")
    got = {r.hypothesisId: r.server.verdict for r in version_reviews(case, versions(case_id))}
    assert got == fixture(case_id)["expected"]["review"]


def test_server_names_where_the_fall_version_is_wrong():
    case = load_case(ROOT / "cases" / "lab-305" / "case.json")
    h1 = next(r for r in version_reviews(case, versions("lab-305")) if r.hypothesisId == "H1").server
    texts = " ".join(w.text for w in h1.wrong)
    # и матрица (брызги не у стремянки), и физика (голова на высоте сидящего, стремянка далеко)
    assert "у стеллажа и стремянки" in texts and "высота головы" in texts and "досягаемость" in texts
    assert all(w.sourceIds for w in h1.wrong) and h1.mechanism == "fall_from_height"


def test_server_consistent_needs_evidence_not_words_of_the_version():
    """Без проверенных предсказаний и без подтверждения уликами — «не хватает данных», а не «согласуется»."""
    case = load_case(ROOT / "cases" / "lab-305" / "case.json")
    bare = Hypothesis(id="H9", title="Что-то случилось", predictions=[])
    assert version_reviews(case, [bare])[0].server.verdict == "gaps"


# --- этап Б: сверка с моделью ---------------------------------------------------------------------


def honest_h1() -> dict:
    return {
        "verdict": "inconsistent",
        "summary": "Версия не согласуется с уликами: по брызгам голова в момент удара была на высоте сидящего, а не падающего со стремянки.",
        "wrong": [{"text": "Рассказ — падение со стремянки назад, а по брызгам голова была на 1,13–1,17 м над полом: так бывает у сидящего.",
                   "citations": ["pat_wall_impact"]}],
        "supported": [],
        "missing": ["Осмотреть стремянку: есть ли на ней следы срыва."],
        "mechanism": "strike_sitting",
    }


def lab_h1():
    case = load_case(ROOT / "cases" / "lab-305" / "case.json")
    hs = versions("lab-305")
    server = next(r for r in version_reviews(case, hs) if r.hypothesisId == "H1").server
    return case, hs[0], server


def test_review_keeps_version_evidence_and_server_apart(tmp_path):
    case, h, server = lab_h1()
    rt, t = make_runtime(tmp_path, honest_h1())
    out = review_version(case, h, server, evidence(case), Names(case).claim, rt)
    assert out["llmStatus"] == "ok" and out["guard"].passed
    ai = out["ai"]
    assert ai.verdict == "inconsistent" and ai.wrong[0].sourceIds == ["pat_wall_impact"] and ai.mechanism == "strike_sitting"
    sent = json.loads(t.requests[0].user)
    assert set(sent) >= {"version", "evidence", "server"}
    assert sent["version"]["narrative"] == h.narrative
    # улики — без версии: ни рассказа криминалиста, ни названия версии в блоке улик нет
    blob = json.dumps(sent["evidence"], ensure_ascii=False)
    assert h.narrative not in blob and h.title not in blob
    assert sent["evidence"]["physics"][0]["compatible"]          # физика по уликам — отдельно от версии
    assert sent["server"]["verdict"] == "inconsistent"


def test_review_cannot_soften_the_algorithm(tmp_path):
    case, h, server = lab_h1()
    soft = {**honest_h1(), "verdict": "consistent", "wrong": []}
    rt, t = make_runtime(tmp_path, soft, honest_h1())
    out = review_version(case, h, server, evidence(case), Names(case).claim, rt)
    assert len(t.requests) == 2 and "мягче вывода алгоритма" in t.requests[1].user
    assert out["ai"].verdict == "inconsistent"

    gaps = {**honest_h1(), "verdict": "gaps"}
    rt, _ = make_runtime(tmp_path, gaps, gaps)
    out = review_version(case, h, server, evidence(case), Names(case).claim, rt)
    assert out["llmStatus"] == "fallback" and out["ai"] is None   # остаётся только вывод алгоритма


def test_review_may_be_stricter_but_must_cite(tmp_path):
    case = load_case(ROOT / "cases" / "lab-305" / "case.json")
    hs = versions("lab-305")
    server = next(r for r in version_reviews(case, hs) if r.hypothesisId == "H2").server
    assert server.verdict == "consistent"
    bare = {"verdict": "inconsistent", "summary": "Версия не согласуется с уликами.",
            "wrong": [{"text": "Стремянку опрокинули позже.", "citations": []}], "supported": [], "missing": []}
    rt, t = make_runtime(tmp_path, bare, bare)
    out = review_version(case, hs[1], server, evidence(case), Names(case).claim, rt)
    assert "без ссылки на материал" in t.requests[1].user and out["ai"] is None


def test_review_rejects_invented_numbers_unknown_ids_blame_and_wrong_mechanism(tmp_path):
    case, h, server = lab_h1()
    bad = honest_h1()
    bad["summary"] = "Голова была на высоте 1,42 м — Белов виновен."
    bad["wrong"][0]["citations"] = ["pat_nowhere"]
    bad["mechanism"] = "fall_from_height"
    rt, t = make_runtime(tmp_path, bad, honest_h1())
    review_version(case, h, server, evidence(case), Names(case).claim, rt)
    retry = t.requests[1].user
    assert "1,42" in retry and "pat_nowhere" in retry and "виновен" in retry and "fall_from_height" in retry


def test_review_salvage_drops_only_the_bad_point(tmp_path):
    case, h, server = lab_h1()
    mixed = honest_h1()
    mixed["supported"] = [{"text": "Стремянка весит 99 кг.", "citations": ["src_photo_wall"]}]
    rt, _ = make_runtime(tmp_path, mixed, mixed)
    out = review_version(case, h, server, evidence(case), Names(case).claim, rt)
    assert out["llmStatus"] == "ok" and not out["guard"].passed
    assert out["ai"].supported == [] and len(out["ai"].wrong) == 1


def test_review_off_raises(tmp_path):
    case, h, server = lab_h1()
    rt, _ = make_runtime(tmp_path, mode="off")
    with pytest.raises(LlmUnavailable):
        review_version(case, h, server, evidence(case), Names(case).claim, rt)


# --- этап А: версии только по уликам ---------------------------------------------------------------


def test_detective_sees_evidence_and_physics_but_not_the_criminalist_versions(tmp_path):
    case = load_case(ROOT / "cases" / "lab-305" / "case.json")
    state = CaseState(hypotheses=versions("lab-305"))
    ctx = build_context(case, state, ["pat_wall_impact"], depth=2, include_rest=True, results=[], contradictions=[],
                        physics=evidence(case)["physics"])
    blob = json.dumps(ctx, ensure_ascii=False)
    assert "physics" in ctx and all(h.title not in blob and h.narrative not in blob for h in state.hypotheses)


def test_detective_passes_mechanism_through(tmp_path):
    from test_agents_mock import detective_ok

    reply = detective_ok()
    reply["hypotheses"][0]["mechanism"] = "fall_from_height"
    rt, _ = make_runtime(tmp_path, reply)
    case = load_case(ROOT / "cases" / "lab-305" / "case.json")
    out = propose_hypotheses(case, {}, rt)
    assert out["hypotheses"][0].mechanism == "fall_from_height" and out["hypotheses"][1].mechanism is None


# --- API ----------------------------------------------------------------------------------------------


def test_api_reviews_and_review_without_model(tmp_path):
    from test_api import build

    client = build(tmp_path)
    ex = client.get("/api/cases/lab-305/examples/hypotheses").json()
    assert client.put("/api/cases/lab-305/hypotheses", json=ex).status_code == 200
    reviews = client.get("/api/cases/lab-305/reviews").json()
    assert {r["hypothesisId"]: r["server"]["verdict"] for r in reviews} == fixture("lab-305")["expected"]["review"]
    assert all(r["ai"] is None and r["llmStatus"] is None for r in reviews)
    r = client.post("/api/cases/lab-305/detective/review", json={"hypothesisId": "H1"})
    body = r.json()
    assert r.status_code == 200 and body["llmStatus"] == "unavailable" and body["ai"] is None
    assert body["server"]["verdict"] == "inconsistent"
    assert client.post("/api/cases/lab-305/detective/review", json={"hypothesisId": "H7"}).status_code == 404


def test_api_review_with_model_saves_nothing(tmp_path):
    from test_api import build, state_file

    client = build(tmp_path, ScriptedTransport(honest_h1()))
    ex = client.get("/api/cases/lab-305/examples/hypotheses").json()
    client.put("/api/cases/lab-305/hypotheses", json=ex)
    before = state_file(tmp_path).read_text(encoding="utf-8")
    body = client.post("/api/cases/lab-305/detective/review", json={"hypothesisId": "H1"}).json()
    assert body["llmStatus"] == "ok" and body["ai"]["verdict"] == "inconsistent" and body["server"]["verdict"] == "inconsistent"
    assert state_file(tmp_path).read_text(encoding="utf-8") == before
