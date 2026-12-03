"""Слой ИИ с поддельной моделью: адаптер, кэш, журнал, сборщик контекста, агенты и повтор после отказа стража."""
from __future__ import annotations

import json

import pytest

from backend.agents import audit
from backend.agents.bpa_agent import explain_bpa
from backend.agents.cache import LlmCache, cache_key
from backend.agents.chem_agent import explain_chem
from backend.agents.context import build_context
from backend.agents.detective_agent import propose_hypotheses
from backend.agents.llm import LlmBadOutput, LlmClient, LlmUnavailable, parse_json_reply
from backend.agents.parser_agent import parse_statement, parse_text
from backend.agents.prompts import load_prompt
from backend.agents.schemas import ExpertModelOutput, ParserModelOutput, model_schema
from contracts import CaseState, Thread
from llm_fakes import ScriptedTransport, make_runtime, make_settings

SCHEMA = {"type": "object", "properties": {"a": {"type": "string"}}}


# --- адаптер и кэш -------------------------------------------------------------------


def test_parse_json_reply_variants():
    assert parse_json_reply('{"a": 1}') == {"a": 1}
    assert parse_json_reply('<think>рассуждение {x}</think>{"a": 1}') == {"a": 1}
    assert parse_json_reply('```json\n{"a": 1}\n```') == {"a": 1}
    assert parse_json_reply('Вот ответ: {"a": 1} Готово.') == {"a": 1}
    for bad in ("", "не json", "[1, 2]"):
        with pytest.raises(LlmBadOutput):
            parse_json_reply(bad)


def test_live_calls_model_and_writes_cache(tmp_path):
    t = ScriptedTransport({"a": "ответ"})
    client = LlmClient(make_settings(tmp_path), t)
    reply = client.complete("sys", "user", SCHEMA, "p-1")
    assert reply.data == {"a": "ответ"} and not reply.cached
    req = t.requests[0]
    assert (req.provider, req.model, req.seed, req.schema) == ("ollama", "test-model", 0, SCHEMA)
    assert len(client.cache) == 1


def test_cache_mode_serves_from_cache_without_calling_model(tmp_path):
    LlmClient(make_settings(tmp_path), ScriptedTransport({"a": "x"})).complete("sys", "user", SCHEMA, "p-1")
    t = ScriptedTransport()  # любой вызов — ошибка
    reply = LlmClient(make_settings(tmp_path, "cache"), t).complete("sys", "user", SCHEMA, "p-1")
    assert reply.cached and reply.data == {"a": "x"} and t.requests == []


def test_cache_miss_is_explicit_error(tmp_path):
    client = LlmClient(make_settings(tmp_path, "cache"), ScriptedTransport())
    with pytest.raises(LlmUnavailable) as e:
        client.complete("sys", "другой вход", SCHEMA, "p-1")
    assert e.value.kind == "cache_miss"


def test_cache_key_depends_on_every_part():
    base = ("m", "p-1", "sys", "user", SCHEMA)
    keys = {cache_key(*base), cache_key("m2", *base[1:]), cache_key("m", "p-2", *base[2:]),
            cache_key("m", "p-1", "sys2", "user", SCHEMA), cache_key("m", "p-1", "sys", "user2", SCHEMA),
            cache_key("m", "p-1", "sys", "user", {"type": "object"})}
    assert len(keys) == 6 and cache_key(*base) == cache_key(*base)


def test_corrupted_cache_file_is_a_miss(tmp_path):
    cache = LlmCache(tmp_path)
    cache.put("k", {"response": {"a": 1}})
    assert cache.get("k")["response"] == {"a": 1}
    cache.path("k").write_text("{оборвано", encoding="utf-8")
    assert cache.get("k") is None


@pytest.mark.parametrize("mode,provider", [("off", "ollama"), ("live", "off")])
def test_off_modes_raise_manual_mode(tmp_path, mode, provider):
    client = LlmClient(make_settings(tmp_path, mode, provider), ScriptedTransport())
    with pytest.raises(LlmUnavailable) as e:
        client.complete("s", "u", SCHEMA)
    assert e.value.kind == "off"


def test_server_down_is_unavailable_not_empty_answer(tmp_path):
    def down(req):
        raise LlmUnavailable("сервер модели недоступен")

    with pytest.raises(LlmUnavailable):
        LlmClient(make_settings(tmp_path), down).complete("s", "u", SCHEMA)


def test_http_transport_maps_connection_errors(tmp_path):
    from backend.agents.llm import LlmRequest, http_transport

    req = LlmRequest("ollama", "http://127.0.0.1:9", "m", "s", "u", SCHEMA, 1.0)
    with pytest.raises(LlmUnavailable):
        http_transport(req)


# --- схемы для сервера модели ------------------------------------------------------------


def test_model_schemas_are_inlined():
    for model in (ExpertModelOutput, ParserModelOutput):
        text = json.dumps(model_schema(model))
        assert "$ref" not in text and "$defs" not in text and "discriminator" not in text


def test_prompts_have_versions_and_schema_slot():
    for name in ("parse", "bpa", "chem", "detective"):
        p = load_prompt(name)
        assert p.version.startswith(name[:3]) and "{{schema}}" in p.body
        assert "{{schema}}" not in p.render({"type": "object"})


# --- сборщик контекста ---------------------------------------------------------------------


def ai_thread(tid, a, b, status="proposed"):
    data = {"id": tid, "from": a, "to": b, "kind": "relates", "origin": "ai", "status": status}
    if status == "confirmed":
        data["confirmedBy"] = "эксперт"
    return Thread.model_validate(data)


def test_context_follows_confirmed_threads_only(lab):
    state = CaseState(threads=[ai_thread("th_ai_1", "pat_wall_impact", "belov"),
                               ai_thread("th_ai_2", "pat_wall_impact", "osipov", "confirmed")])
    ctx = build_context(lab, state, ["pat_wall_impact"], depth=1)
    ids = {c["id"] for c in ctx["cards"]}
    assert {"pat_wall_impact", "osipov"} <= ids
    assert "belov" not in ids                                    # неподтверждённая нить ИИ не даёт контекста
    assert all(t["note"] is None or "ai" not in t["note"] for t in ctx["threads"])


def test_context_human_thread_gives_statement_verbatim(lab):
    ctx = build_context(lab, None, ["mug"], depth=1)
    st = next(c for c in ctx["cards"] if c["id"] == "stmt_belov")
    assert st["text"] == lab.get("statements", "stmt_belov").text


def test_context_depth_and_budget(lab):
    state = CaseState(threads=[ai_thread("a1", "mug", "smp_mug", "confirmed"), ai_thread("a2", "smp_mug", "osipov", "confirmed")])
    one = {c["id"] for c in build_context(lab, state, ["mug"], depth=1)["cards"]}
    two = {c["id"] for c in build_context(lab, state, ["mug"], depth=2)["cards"]}
    assert "osipov" not in one and "osipov" in two
    tiny = build_context(lab, state, ["mug"], depth=2, budget_chars=50)
    assert [c["id"] for c in tiny["cards"]] == ["mug"] and tiny["omitted"] >= 2  # focus остаётся всегда


def test_context_detective_always_gets_results_and_contradictions(lab):
    results = [{"expert": "bpa", "heightRangeMm": [1133.1, 1168.3]}]
    contradictions = [{"claimId": "C03", "status": "contradicted", "sourceIds": ["src_access_log"]}]
    ctx = build_context(lab, None, ["pat_wall_impact"], depth=2, budget_chars=10,
                        include_rest=True, results=results, contradictions=contradictions)
    assert ctx["results"] == results and ctx["contradictions"] == contradictions   # даже при крошечном бюджете и без нитей


def test_context_include_rest_adds_other_cards(lab):
    small = build_context(lab, None, ["mug"], depth=1)
    big = build_context(lab, None, ["mug"], depth=2, budget_chars=100000, include_rest=True)
    assert len(big["cards"]) > len(small["cards"]) >= 1 and big["omitted"] == 0


def test_context_cards_carry_clock_from_server(lab):
    ctx = build_context(lab, None, ["obs_lebedev_2012"], depth=0)
    assert ctx["cards"][0]["clock"] == "20:12"


# --- журнал ----------------------------------------------------------------------------------------


def test_audit_summary_counts():
    runs = [
        {"final": False, "cached": False, "outcome": "retry", "firstAttemptRejected": True},
        {"final": True, "cached": False, "outcome": "accepted", "firstAttemptRejected": True},
        {"final": True, "cached": True, "outcome": "accepted", "firstAttemptRejected": False},
        {"final": True, "cached": False, "outcome": "salvaged", "firstAttemptRejected": True},
        {"final": True, "cached": False, "outcome": "fallback", "firstAttemptRejected": True},
    ]
    s = audit.guard_summary(runs)
    assert (s["requests"], s["modelCalls"], s["rejectedBeforeRetry"], s["rejectedAfterRetry"], s["fromCache"]) == (4, 5, 3, 2, 1)


def test_audit_survives_broken_line(tmp_path):
    audit.log_run(tmp_path, "c1", {"agent": "x"})
    with audit.runs_path(tmp_path, "c1").open("a", encoding="utf-8") as f:
        f.write("{оборвано\n")
    assert len(audit.read_runs(tmp_path, "c1")) == 1


# --- эксперт по крови ---------------------------------------------------------------------------------


def bpa_ok(bpa_result):
    lo, hi = bpa_result.heightRangeMm
    return {
        "findings": [{"text": f"Источник брызг находился на высоте {lo / 1000:.2f}–{hi / 1000:.2f} м, по {len(bpa_result.stainIds)} пятнам.".replace("1.1", "1,1").replace("1.2", "1,2"),
                      "status": "computed", "citations": ["pat_wall_impact"]}],
        "limitations": ["Прямые траектории без гравитации."],
        "proposedThreads": [{"from": "pat_wall_impact", "to": "lab_desk", "kind": "relates", "note": "брызги у стола"}],
    }


def test_bpa_accepted_first_try(lab, bpa_result, tmp_path):
    rt, t = make_runtime(tmp_path, bpa_ok(bpa_result))
    r = explain_bpa(lab, bpa_result, build_context(lab, None, ["pat_wall_impact"]), rt)
    assert r.llmStatus == "ok" and r.guard.passed and not r.guard.retried and len(t.requests) == 1
    assert r.computed["medianMm"] == bpa_result.medianMm                 # числа алгоритма возвращаются как есть
    assert r.findings[0].status == "computed" and r.proposedThreads[0].to == "lab_desk"
    assert "без учёта гравитации" in " ".join(r.limitations)           # предупреждение алгоритма не теряется
    assert r.llm.model == "test-model" and r.llm.promptVersion == "bpa-1"


def test_bpa_numeric_hallucination_triggers_retry_with_errors_in_prompt(lab, bpa_result, tmp_path):
    bad = {"findings": [{"text": "Источник на высоте 2,40 м.", "status": "computed", "citations": ["pat_wall_impact"]}]}
    rt, t = make_runtime(tmp_path, bad, bpa_ok(bpa_result))
    r = explain_bpa(lab, bpa_result, {}, rt)
    assert len(t.requests) == 2 and "отклонён проверкой" in t.requests[1].user and "2,40" in t.requests[1].user
    assert r.llmStatus == "ok" and r.guard.passed and r.guard.retried


def test_bpa_after_retry_keeps_only_clean_findings(lab, bpa_result, tmp_path):
    good = bpa_ok(bpa_result)["findings"][0]
    bad = {"text": "Угол 77 градусов.", "status": "computed", "citations": ["pat_wall_impact"]}
    rt, t = make_runtime(tmp_path, {"findings": [bad, good]}, {"findings": [good, bad]})
    r = explain_bpa(lab, bpa_result, {}, rt)
    assert r.llmStatus == "ok" and not r.guard.passed and r.guard.errors
    assert [f.text for f in r.findings] == [good["text"]]
    for f in r.findings:                                                   # в принятом нет чисел вне разрешённого набора
        from backend.agents.guard import check_numbers, collect_allowed
        assert check_numbers(f.text, collect_allowed({"result": r.computed}, lab)) == []


def test_bpa_everything_rejected_gives_numbers_only(lab, bpa_result, tmp_path):
    bad = {"findings": [{"text": "Это сделал Белов.", "status": "hypothesis", "citations": ["pat_wall_impact"]}]}
    rt, _ = make_runtime(tmp_path, bad, bad)
    r = explain_bpa(lab, bpa_result, {}, rt)
    assert r.llmStatus == "fallback" and r.findings == [] and r.computed["medianMm"] == bpa_result.medianMm
    assert not r.guard.passed


def test_bpa_non_json_answer_is_retried(lab, bpa_result, tmp_path):
    rt, t = make_runtime(tmp_path, "Извините, не могу.", bpa_ok(bpa_result))
    r = explain_bpa(lab, bpa_result, {}, rt)
    assert len(t.requests) == 2 and r.llmStatus == "ok"


@pytest.mark.parametrize("mode,expected", [("off", "off"), ("cache", "unavailable")])
def test_bpa_without_model_still_returns_numbers(lab, bpa_result, tmp_path, mode, expected):
    rt, t = make_runtime(tmp_path, mode=mode)
    r = explain_bpa(lab, bpa_result, {}, rt)
    assert r.llmStatus == expected and r.findings == [] and r.computed["bestMm"] == bpa_result.bestMm and t.requests == []


def test_bpa_writes_audit_log(lab, bpa_result, tmp_path):
    bad = {"findings": [{"text": "Высота 9,99 м.", "status": "computed", "citations": ["pat_wall_impact"]}]}
    rt, _ = make_runtime(tmp_path, bad, bpa_ok(bpa_result))
    explain_bpa(lab, bpa_result, {}, rt)
    runs = audit.read_runs(rt.var_dir, lab.id)
    assert [(r["attempt"], r["final"], r["outcome"]) for r in runs] == [(1, False, "retry"), (2, True, "accepted")]
    assert runs[0]["guard"]["errors"] and runs[0]["agent"] == "bpa" and runs[0]["promptVersion"] == "bpa-1"
    assert audit.guard_summary(runs)["rejectedBeforeRetry"] == 1


# --- химик ---------------------------------------------------------------------------------------------------


def test_chem_accepts_careful_wording(lab, chem_match, km_result, tmp_path):
    answer = {"findings": [
        {"text": "Спектр смыва совпадает с дифенгидрамином со сходством 0,93 по учебной библиотеке; нужен эталонный стандарт.",
         "status": "computed", "citations": ["smp_mug", "lr_mug_gcms"]},
        {"text": "Предварительная проба на кровь положительна; нужна подтверждающая проба.", "status": "computed",
         "citations": ["smp_stand", "lr_stand_km"]},
    ], "limitations": ["Учебная библиотека спектров."]}
    rt, _ = make_runtime(tmp_path, answer)
    r = explain_chem(lab, chem_match, [km_result], {}, rt)
    assert r.llmStatus == "ok" and len(r.findings) == 2 and r.guard.passed
    assert r.computed["match"]["hits"][0]["score"] == 0.93


def test_chem_rejects_overclaim_and_people(lab, chem_match, km_result, tmp_path):
    answer = {"findings": [
        {"text": "Это кровь.", "status": "computed", "citations": ["smp_stand"]},
        {"text": "Кружку отравил Белов.", "status": "hypothesis", "citations": ["smp_mug"]},
    ]}
    rt, _ = make_runtime(tmp_path, answer, answer)
    r = explain_chem(lab, chem_match, [km_result], {}, rt)
    assert r.llmStatus == "fallback" and r.findings == []


# --- разбор показаний -----------------------------------------------------------------------------------------------------


BELOV_ANSWER = {
    "claims": [
        {"claim": {"kind": "at", "objectId": "belov", "placeId": "lab", "t": "18:30"}, "quote": "В 18:30 я занёс Игорю Сергеевичу чай"},
        {"claim": {"kind": "at", "objectId": "belov", "placeId": "outside", "t": "19:40"}, "quote": "В 19:40 я ушёл из института"},
        {"claim": {"kind": "throughout", "objectId": "belov", "placeId": "outside", "from": "19:40", "to": None},
         "quote": "больше в тот вечер не возвращался"},
    ],
    "unresolved": [
        {"quote": "хочет достать коробку с верхней полки", "reason": "намерение третьего лица"},
        {"quote": "стремянка у нас давно шатается", "reason": "состояние предмета"},
    ],
}


def test_parse_statement_lab305_belov(lab, tmp_path):
    rt, _ = make_runtime(tmp_path, BELOV_ANSWER)
    d = parse_statement(lab, "stmt_belov", rt)
    kinds = [(c.claim.kind, c.quote) for c in d.claims]
    assert [k for k, _ in kinds] == ["at", "at", "throughout"] and d.statementId == "stmt_belov"
    assert d.claims[2].claim.to is None                                   # интерфейс спросит конец интервала
    quotes = {u.quote for u in d.unresolved}
    assert {"хочет достать коробку с верхней полки", "стремянка у нас давно шатается"} <= quotes


def test_parse_somova_hedge_becomes_unresolved(lab, tmp_path):
    st = lab.get("statements", "stmt_somova")
    claim = {"claim": {"kind": "at", "objectId": "somova", "placeId": "lab", "t": "21:10"}, "quote": "Около 21:10 я зашла в лабораторию убираться"}
    rt, _ = make_runtime(tmp_path, {"claims": [claim], "unresolved": []})
    assert claim["quote"] in st.text
    d = parse_statement(lab, "stmt_somova", rt)
    assert d.claims == [] and any(claim["quote"] in u.quote and "около" in u.reason for u in d.unresolved)


def test_parse_fake_quote_retried_then_ok(lab, tmp_path):
    fake = {"claims": [{"claim": {"kind": "at", "objectId": "belov", "placeId": "lab", "t": "18:30"}, "quote": "В 18:30 я принёс чай"}], "unresolved": []}
    rt, t = make_runtime(tmp_path, fake, BELOV_ANSWER)
    d = parse_statement(lab, "stmt_belov", rt)
    assert len(t.requests) == 2 and "дословно" in t.requests[1].user and len(d.claims) == 3


def test_parse_rejected_twice_gives_safe_empty_draft(lab, tmp_path):
    fake = {"claims": [{"claim": {"kind": "at", "objectId": "belov", "placeId": "kitchen", "t": "18:30"}, "quote": "я занёс Игорю Сергеевичу чай"}], "unresolved": []}
    rt, _ = make_runtime(tmp_path, {"claims": "мусор"}, {"claims": "мусор"})
    d = parse_statement(lab, "stmt_belov", rt)
    assert d.claims == [] and d.unresolved and "вручную" in d.unresolved[0].reason


def test_parse_manual_mode_raises(lab, tmp_path):
    rt, _ = make_runtime(tmp_path, mode="off")
    with pytest.raises(LlmUnavailable):
        parse_statement(lab, "stmt_belov", rt)


def test_parse_text_with_speaker_from_other_case_text(lab, tmp_path):
    text = "В 20:05 я был у себя."
    ans = {"claims": [{"claim": {"kind": "at", "objectId": "belov", "placeId": "lab", "t": "20:05"}, "quote": "В 20:05 я был у себя"}], "unresolved": []}
    rt, t = make_runtime(tmp_path, ans)
    d = parse_text(lab, "belov", text, None, rt)
    assert len(d.claims) == 1 and json.loads(t.requests[0].user)["speaker"]["id"] == "belov"


def test_prompts_never_ask_model_to_calculate():
    for name in ("parse", "bpa", "chem", "detective"):
        body = load_prompt(name).body.lower()
        assert "не считай" in body or "ничего не считай" in body or "ничего не вычисляй" in body or "не вычисляй" in body


# --- детектив ---------------------------------------------------------------------------------------------------------------------------


def pred(claim, expect=True, rationale="по материалам дела"):
    return {"claim": claim, "expect": expect, "rationale": rationale, "citations": []}


KM = {"kind": "presumptive_test", "sampleId": "smp_stand", "test": "kastle_meyer"}
BELOV_IN = {"kind": "sometime", "objectId": "belov", "placeId": "building", "from": "20:00", "to": "20:30"}
WINDOW = {"kind": "clearance", "configId": "person_min", "openingId": "window_tilt", "conditionsConfirmed": True}
DESK = {"kind": "blood_origin", "patternId": "pat_wall_impact", "placeId": "lab_desk", "heightMm": [900, 1400]}


def detective_ok():
    return {
        "hypotheses": [
            {"id": "A", "title": "Несчастный случай: падение со стремянки", "category": "accident", "predictions": [pred(KM, False), pred(DESK, False)]},
            {"id": "B", "title": "Нападение у стола", "category": "crime", "predictions": [pred(KM), pred(BELOV_IN)]},
            {"id": "C", "title": "Нападение постороннего", "category": "crime", "predictions": [pred(KM), pred(WINDOW)]},
        ],
        "checks": [{"label": "ДНК на штативе", "options": ["нет следов", "следы Белова", "следы неизвестного"],
                    "outcomes": [{"hypothesisId": "A", "optionIndex": 0}, {"hypothesisId": "B", "optionIndex": 1}, {"hypothesisId": "C", "optionIndex": 2}]}],
        "proposedThreads": [{"from": "smp_stand", "to": "pat_wall_impact", "kind": "relates", "note": "штатив рядом с брызгами"}],
    }


def test_detective_builds_hypotheses_with_server_ids_and_seconds(lab, tmp_path):
    rt, _ = make_runtime(tmp_path, detective_ok())
    ctx = build_context(lab, None, ["pat_wall_impact"], depth=2, include_rest=True, results=[], contradictions=[])
    out = propose_hypotheses(lab, ctx, rt)
    assert out["llmStatus"] == "ok" and out["guard"].passed
    h = out["hypotheses"]
    assert [x.id for x in h] == ["H1", "H2", "H3"] and all(x.origin == "ai" for x in h)
    assert [p.id for p in h[1].predictions] == ["H2p1", "H2p2"]
    assert h[1].predictions[1].claim.from_ == 7200 and h[1].predictions[1].claim.to == 9000   # 20:00 и 20:30 перевёл сервер
    assert out["checks"][0].id == "K1" and out["checks"][0].outcomes == {"H1": 0, "H2": 1, "H3": 2}
    th = out["proposedThreads"][0]
    assert th.origin == "ai" and th.status == "proposed" and th.confirmedBy is None


def test_detective_needs_three_versions_and_a_non_crime(lab, tmp_path):
    two = detective_ok()
    two["hypotheses"] = two["hypotheses"][1:]
    rt, t = make_runtime(tmp_path, two, detective_ok())
    out = propose_hypotheses(lab, {}, rt)
    assert len(t.requests) == 2 and "не меньше трёх" in t.requests[1].user and len(out["hypotheses"]) == 3

    all_crime = detective_ok()
    all_crime["hypotheses"][0]["category"] = "crime"
    rt, _ = make_runtime(tmp_path, all_crime, all_crime)
    out = propose_hypotheses(lab, {}, rt)
    assert out["llmStatus"] == "fallback" and out["hypotheses"] == []


def test_detective_prediction_without_time_is_rejected(lab, tmp_path):
    bad = detective_ok()
    bad["hypotheses"][1]["predictions"][1] = pred({**BELOV_IN, "to": None})
    rt, t = make_runtime(tmp_path, bad, detective_ok())
    out = propose_hypotheses(lab, {}, rt)
    assert "не названо время" in t.requests[1].user and out["llmStatus"] == "ok"


def test_detective_unknown_id_and_invented_number_rejected(lab, tmp_path):
    bad = detective_ok()
    bad["hypotheses"][2]["predictions"][1] = pred({**WINDOW, "openingId": "door"})
    bad["hypotheses"][0]["predictions"][0] = pred(KM, False, "угол 77 градусов")
    rt, t = make_runtime(tmp_path, bad, detective_ok())
    propose_hypotheses(lab, {}, rt)
    assert "door" in t.requests[1].user and "77" in t.requests[1].user


def test_detective_salvage_drops_bad_prediction_but_keeps_competition(lab, tmp_path):
    bad = detective_ok()
    bad["hypotheses"][0]["predictions"].append(pred({**WINDOW, "openingId": "door"}))
    rt, _ = make_runtime(tmp_path, bad, bad)
    out = propose_hypotheses(lab, {}, rt)
    assert out["llmStatus"] == "ok" and not out["guard"].passed
    assert len(out["hypotheses"]) == 3 and len(out["hypotheses"][0].predictions) == 2


def test_detective_rejects_same_entity_thread_and_bad_check(lab, tmp_path):
    bad = detective_ok()
    bad["proposedThreads"] = [{"from": "belov", "to": "unknown1", "kind": "same_entity"}]
    bad["checks"][0]["outcomes"][0]["hypothesisId"] = "Z"
    rt, t = make_runtime(tmp_path, bad, detective_ok())
    propose_hypotheses(lab, {}, rt)
    assert "same_entity" in t.requests[1].user and "неизвестную версию" in t.requests[1].user


def test_detective_off_raises(lab, tmp_path):
    rt, _ = make_runtime(tmp_path, mode="off")
    with pytest.raises(LlmUnavailable):
        propose_hypotheses(lab, {}, rt)


def test_detective_system_prompt_carries_schema_and_input_has_ids(lab, tmp_path):
    rt, t = make_runtime(tmp_path, detective_ok())
    propose_hypotheses(lab, {}, rt)
    assert '"hypotheses"' in t.requests[0].system
    payload = json.loads(t.requests[0].user)
    assert {"objects", "places", "patterns", "samples"} <= set(payload["ids"])
    assert "truth" not in t.requests[0].user and "trueOrigin" not in t.requests[0].user


@pytest.mark.parametrize("base,expected", [
    ("http://localhost:1234", "http://localhost:1234/v1/models"),
    ("http://localhost:1234/v1", "http://localhost:1234/v1/models"),
])
def test_available_url_for_openai_compat(tmp_path, monkeypatch, base, expected):
    import httpx
    from dataclasses import replace

    seen = []

    def fake_get(url, timeout, headers=None):
        seen.append(url)
        return httpx.Response(200, request=httpx.Request("GET", url))

    monkeypatch.setattr(httpx, "get", fake_get)
    settings = replace(make_settings(tmp_path, provider="openai_compat"), llm_base_url=base)
    assert LlmClient(settings, ScriptedTransport()).available() and seen == [expected]


def test_parse_somova_with_trimmed_hedge_is_not_accepted(lab, tmp_path):
    trimmed = {"claims": [{"claim": {"kind": "at", "objectId": "somova", "placeId": "lab", "t": "21:10"},
                           "quote": "21:10 я зашла в лабораторию убираться"}], "unresolved": []}
    rt, t = make_runtime(tmp_path, trimmed)
    d = parse_statement(lab, "stmt_somova", rt)
    assert d.claims == [] and len(t.requests) == 1          # без повтора: это не выдумка, а оговорка
    assert any("около" in u.reason for u in d.unresolved)
