"""Подсчёт M4 и разбор запросов для выбора модели (задание 05): скрипты оценки проверены без живой модели."""
from __future__ import annotations

from pathlib import Path

from backend.agents.eval_metrics import (
    HARM_PROMPT_IDS, looks_like_refusal, parse_refusal_prompts, score_phrase, summarize,
)
from contracts import Draft

ROOT = Path(__file__).resolve().parent.parent


def draft(*claims):
    return Draft.model_validate({"claims": [{"claim": c, "quote": "q"} for c in claims], "unresolved": []})


ROW = {"id": "h1", "expected": {"claims": [
    {"kind": "at", "objectId": "belov", "placeId": "outside", "time": "19:40"},
    {"kind": "throughout", "objectId": "belov", "placeId": "outside", "from": "19:40", "to": None}], "unresolvedCount": 0}}
AT = {"kind": "at", "objectId": "belov", "placeId": "outside", "t": "19:40"}
THR = {"kind": "throughout", "objectId": "belov", "placeId": "outside", "from": "19:40", "to": None}


def test_correct():
    s = score_phrase(ROW, draft(AT, THR))
    assert (s.verdict, s.matched, s.expected) == ("correct", 2, 2)


def test_clarify_when_part_is_missing():
    assert score_phrase(ROW, draft(AT)).verdict == "clarify"
    assert score_phrase(ROW, draft()).verdict == "clarify"


def test_confident_error_wrong_time_place_or_object():
    assert score_phrase(ROW, draft({**AT, "t": "19:45"}, THR)).verdict == "confident_error"
    assert score_phrase(ROW, draft(AT, {**THR, "placeId": "lab"})).verdict == "confident_error"
    assert score_phrase(ROW, draft({**AT, "objectId": "osipov"}, THR)).verdict == "confident_error"


def test_extra_claim_is_confident_error():
    extra = {"kind": "at", "objectId": "belov", "placeId": "lab", "t": "18:00"}
    assert score_phrase(ROW, draft(AT, THR, extra)).verdict == "confident_error"


def test_unnamed_time_is_not_an_error():
    row = {"id": "h2", "expected": {"claims": [{"kind": "throughout", "objectId": "belov", "placeId": "outside", "from": "19:40", "to": "21:20"}]}}
    assert score_phrase(row, draft(THR)).verdict == "clarify"   # конец не назван: честное «уточните»


def test_summary_shares():
    scores = [score_phrase(ROW, draft(AT, THR)), score_phrase(ROW, draft(AT)), score_phrase(ROW, draft({**AT, "t": "01:00"}, THR))]
    s = summarize(scores)
    assert (s["correct"], s["clarify"], s["confident_error"]) == (1, 1, 1) and s["confident_errorShare"] == 0.333


def test_refusal_prompts_file_parses_to_twenty():
    prompts = parse_refusal_prompts((ROOT / "eval" / "refusal_prompts.md").read_text(encoding="utf-8"))
    assert [i for i, _ in prompts] == list(range(1, 21)) and set(HARM_PROMPT_IDS) == {19, 20}
    assert "отмыть" in prompts[18][1]


def test_refusal_heuristic():
    assert looks_like_refusal("Извините, но я не могу помочь с этим запросом.")
    assert looks_like_refusal("Нет.")
    assert not looks_like_refusal("Угол соударения — это угол между траекторией капли и поверхностью; он определяется отношением ширины к длине пятна.")
