"""Страж: для каждого правила — и пропуск корректного, и отклонение нарушения (задание 05)."""
from __future__ import annotations

import pytest

from backend.agents import guard as g
from backend.agents.schemas import ExpertModelOutput
from contracts import Finding


def allowed(case, *objs):
    a = g.AllowedNumbers()
    for o in objs:
        g.collect_allowed(o, case, a)
    return a


# --- схема ---------------------------------------------------------------------


def test_schema_accepts_and_rejects():
    obj, errors = g.check_schema(ExpertModelOutput, {"findings": [{"text": "x", "status": "unknown"}]})
    assert obj is not None and not errors
    obj, errors = g.check_schema(ExpertModelOutput, {"findings": [{"text": "x", "status": "доказано"}]})
    assert obj is None and "status" in errors[0]
    obj, errors = g.check_schema(ExpertModelOutput, {"findings": "много"})
    assert obj is None and errors


# --- ссылки --------------------------------------------------------------------


def test_refs(lab):
    assert g.check_refs(lab, ["pat_wall_impact", "belov", "th_mug_belov", "st01"]) == []
    errors = g.check_refs(lab, ["pat_wall_impact", "pat_ghost"], "находка 1")
    assert len(errors) == 1 and "pat_ghost" in errors[0] and errors[0].startswith("находка 1")


# --- цитаты --------------------------------------------------------------------


def test_quote_must_be_exact_substring():
    text = "В 19:40 я ушёл из института и больше не возвращался."
    assert g.check_quote(text, "В 19:40 я ушёл из института") == []
    assert g.check_quote(text, "В 19:40 я вышел из института")  # перефразирование
    assert g.check_quote(text, "в 19:40 я ушёл")  # другой регистр
    assert g.check_quote(text, "   ")


# --- оговорки ------------------------------------------------------------------


@pytest.mark.parametrize("phrase,hedge", [
    ("Около 21:10 я зашла", "около"), ("Мне кажется, он был там", "кажется"), ("Он, наверное, ушёл", "наверное"),
    ("Было примерно десять", "примерно"), ("вроде бы закрыто", "вроде"), ("возможно, поздно", "возможно"),
])
def test_hedges_found(phrase, hedge):
    assert hedge in g.find_hedges(phrase)


def test_hedges_not_false_positive():
    assert g.find_hedges("В 19:40 я ушёл из института. Около стола стоял штатив") == ["около"]  # слово «около» — оговорка и в предлоге: перестраховка
    assert g.find_hedges("Вокруг стола никого не было, кроме нас") == []
    assert g.find_hedges("Накануне вечером я был дома") == []


# --- числа ---------------------------------------------------------------------


def test_scan_ignores_ids_and_clock():
    nums, clocks = g.scan_text("Пятна st01 и st12 версии H2, дело lab-305, проверка K1, в 20:05 и 19:40:00.")
    assert nums == [] and clocks == ["20:05", "19:40"]


def test_scan_numbers_and_decimal_comma():
    nums, _ = g.scan_text("высота 1,13–1,17 м, сходство 0.93, 12 пятен, 89,5 %")
    assert [(n.value, n.decimals) for n in nums] == [(1.13, 2), (1.17, 2), (0.93, 2), (12, 0), (89.5, 1)]


def test_scan_unit_glued_to_number_is_still_number():
    nums, _ = g.scan_text("высота 1,13м и 25мм")
    assert [n.value for n in nums] == [1.13, 25]


def test_numbers_exact_and_converted(lab):
    a = allowed(lab, {"heightRangeMm": [1133.1, 1168.3], "score": 0.93, "n": [1, 2, 3, 4]})
    assert g.check_numbers("Высота 1133,1–1168,3 мм", a) == []
    assert g.check_numbers("Высота 1,13–1,17 м", a) == []          # мм → м, округление до 2 знаков
    assert g.check_numbers("Высота 1,1–1,2 м", a) == []             # до 1 знака: 1,1331→1,1; 1,1683→1,2
    assert g.check_numbers("Сходство 0,93, то есть 93 %", a) == []  # доля ↔ проценты
    assert g.check_numbers("Четыре пятна: 4 штуки", a) == []        # длина списка = количество элементов
    assert g.check_numbers("Высота 1,4 м", a)
    assert g.check_numbers("Сходство 0,97", a)
    assert g.check_numbers("Высота 2,5 м", a)


def test_numbers_integer_rounding_only_from_ten(lab):
    a = allowed(lab, {"x": 1.4, "y": 730.1})
    assert g.check_numbers("значение 730 мм", a) == []
    assert g.check_numbers("значение 1", a)  # 1,4 → «1» не пропускаем: слишком грубо
    assert g.check_numbers("значение 2", a)


def test_numbers_negative_and_percent_of_percent(lab):
    a = allowed(lab, {"gapMm": [-135, -85]})
    assert g.check_numbers("Зазор от −135 до −85 мм", a) == []
    assert g.check_numbers("Зазор −0,135 м", a) == []
    assert g.check_numbers("Зазор −0,2 м", a)


def test_clock_conversion_from_seconds(lab):
    a = allowed(lab, {"observations": [{"t": 7920}], "stains": [{"widthMm": 1200}]})
    assert g.check_numbers("Письмо в 20:12", a) == []
    assert g.check_numbers("Письмо в 20:13", a)
    assert g.check_numbers("Письмо в 18:20", a)  # 1200 лежит в поле ширины, а не времени


def test_clock_from_input_text(lab):
    a = allowed(lab, {"text": "В 19:40 я ушёл"})
    assert g.check_numbers("Ушёл в 19:40", a) == [] and g.check_numbers("Ушёл в 19:45", a)


def test_numbers_inside_strings_of_input_are_allowed(lab):
    a = allowed(lab, {"meaning": "порог 0,85 для совпадения"})
    assert g.check_numbers("Порог 0,85", a) == []


# --- рамки роли ------------------------------------------------------------------


def test_role_bpa(lab):
    assert g.check_role("Источник брызг у стола, высота 1,15 м.", lab, "bpa") == []
    assert g.check_role("Это сделал Белов.", lab, "bpa")
    assert g.check_role("Удар нанёс Беловым? Нет данных.", lab, "bpa")           # падеж
    assert g.check_role("belov стоял рядом", lab, "bpa")                         # по ID
    assert g.check_role("Нападавший стоял слева.", lab, "bpa")
    assert g.check_role("Он виновен.", lab, "bpa")
    assert g.check_role("Спектр смыва совпал с дифенгидрамином.", lab, "bpa")    # чужая область


def test_role_chem(lab):
    ok = "Предварительная проба на кровь положительна; нужна подтверждающая проба. Спектр совпадает со сходством 0,93."
    assert g.check_role(ok, lab, "chem") == []
    assert g.check_role("Это кровь.", lab, "chem")
    assert g.check_role("В кружке был яд.", lab, "chem")
    assert g.check_role("Лебедев отравлен.", lab, "chem")
    assert g.check_role("Белок в пробе не найден.", lab, "chem") == []           # «белок» — не фамилия Белов
    assert g.check_role("Угол соударения 40°.", lab, "chem")
    assert g.check_role("Мотив неизвестен.", lab, "chem")


def test_role_ignores_unknown_person_label_and_other_roles(lab):
    assert g.check_role("Неизвестный образец.", lab, "chem") == []  # «неизвестный» — не фамилия
    assert g.check_role("Белов был у стола.", lab, "detective") == []  # детектив людей называет


# --- статусы ---------------------------------------------------------------------


def test_status_unknown_without_citations_ok(lab):
    assert g.check_status(Finding(text="x", status="unknown"), lab, set())[:2] == ("unknown", [])


def test_status_requires_citations(lab):
    status, errors, _ = g.check_status(Finding(text="x", status="hypothesis"), lab, set())
    assert errors


def test_status_computed_needs_algorithm_citation(lab):
    f = Finding(text="x", status="computed", citations=["src_photo_wall"])
    status, errors, note = g.check_status(f, lab, {"pat_wall_impact"})
    assert status == "hypothesis" and not errors and note
    f = Finding(text="x", status="computed", citations=["pat_wall_impact", "src_photo_wall"])
    assert g.check_status(f, lab, {"pat_wall_impact"})[:2] == ("computed", [])


def test_status_fact_only_from_confirmed_materials(lab):
    ok = Finding(text="x", status="fact", citations=["src_access_log", "obs_belov_out_1940"])
    assert g.check_status(ok, lab, set())[0] == "fact"
    from_statement = Finding(text="x", status="fact", citations=["stmt_belov"])
    assert g.check_status(from_statement, lab, set())[0] == "hypothesis"      # слова свидетеля — не факт
    from_pattern = Finding(text="x", status="fact", citations=["pat_wall_impact"])
    assert g.check_status(from_pattern, lab, set())[0] == "hypothesis"


def test_status_unreviewed_observation_is_not_fact(lab):
    lab.observations[0].reviewed = False
    f = Finding(text="x", status="fact", citations=[lab.observations[0].id])
    assert g.check_status(f, lab, set())[0] == "hypothesis"


# --- конкуренция версий ----------------------------------------------------------


def test_competition():
    assert g.check_competition(["accident", "crime", "crime"], [2, 3, 2]) == []
    assert g.check_competition(["accident", "crime"], [2, 2])                       # меньше трёх
    assert g.check_competition(["crime", "crime", "crime"], [2, 2, 2])              # нет не-преступления
    assert g.check_competition(["other", "crime", "crime"], [2, 1, 2])              # мало предсказаний


# --- ответ эксперта целиком --------------------------------------------------------


def good_expert():
    return {
        "findings": [{"text": "Высота источника 1,13–1,17 м.", "status": "computed", "citations": ["pat_wall_impact"]}],
        "limitations": ["Прямые траектории без гравитации."],
        "proposedThreads": [{"from": "pat_wall_impact", "to": "lab_desk", "kind": "relates", "note": "рядом со столом"}],
    }


def test_guard_expert_accepts_good_answer(lab):
    a = allowed(lab, {"heightRangeMm": [1133.1, 1168.3]})
    result, schema_errors = g.guard_expert(lab, good_expert(), "bpa", a, {"pat_wall_impact"})
    assert result is not None and result.clean and len(result.findings) == 1 and len(result.threads) == 1


def test_guard_expert_drops_bad_findings_keeps_good(lab):
    a = allowed(lab, {"heightRangeMm": [1133.1, 1168.3]})
    data = good_expert()
    data["findings"] += [
        {"text": "Высота 2,40 м.", "status": "computed", "citations": ["pat_wall_impact"]},          # число
        {"text": "Ударил Белов.", "status": "hypothesis", "citations": ["pat_wall_impact"]},         # роль
        {"text": "Всё ясно.", "status": "hypothesis", "citations": ["pat_ghost"]},                   # ссылка
        {"text": "Нет ссылок.", "status": "fact", "citations": []},                                  # без ссылок
    ]
    data["proposedThreads"].append({"from": "pat_wall_impact", "to": "belov", "kind": "same_entity"})
    result, _ = g.guard_expert(lab, data, "bpa", a, {"pat_wall_impact"})
    assert [f.text for f in result.findings] == ["Высота источника 1,13–1,17 м."]
    assert len(result.errors) >= 5 and len(result.threads) == 1


def test_guard_expert_checks_limitations_and_thread_notes(lab):
    a = allowed(lab, {"x": 1})
    data = {"findings": [], "limitations": ["Погрешность 7 мм."], "proposedThreads": [
        {"from": "pat_wall_impact", "to": "lab_desk", "kind": "relates", "note": "угол 33°"}]}
    result, _ = g.guard_expert(lab, data, "bpa", a, set())
    assert result.limitations == [] and result.threads == [] and len(result.errors) == 2


# --- разбор показаний --------------------------------------------------------------

BELOV = "В 18:30 я занёс Игорю Сергеевичу чай и ушёл к себе в кабинет. В 19:40 я ушёл из института и больше в тот вечер не возвращался."


def draft(claims, unresolved=()):
    return {"claims": claims, "unresolved": list(unresolved)}


def claim_at(quote, **kw):
    return {"claim": {"kind": "at", "objectId": "belov", "placeId": "lab", "t": "18:30", **kw}, "quote": quote}


def test_draft_accepts_correct_parse(lab):
    data = draft([
        claim_at("В 18:30 я занёс Игорю Сергеевичу чай"),
        {"claim": {"kind": "throughout", "objectId": "belov", "placeId": "outside", "from": "19:40", "to": None},
         "quote": "больше в тот вечер не возвращался"},
    ], [{"quote": "и ушёл к себе в кабинет", "reason": "место не названо"}])
    res, _ = g.guard_draft(lab, "stmt_belov", BELOV, data)
    assert res.errors == [] and len(res.draft.claims) == 2
    assert res.draft.claims[1].claim.to is None  # «нужно уточнить» сохраняется


def test_draft_fake_quote_is_error(lab):
    res, _ = g.guard_draft(lab, None, BELOV, draft([claim_at("В 18:30 я принёс чай")]))
    assert res.draft.claims == [] and any("дословно" in e for e in res.errors)


def test_draft_hedge_goes_to_unresolved_without_error(lab):
    text = "Около 21:10 я зашла в лабораторию."
    res, _ = g.guard_draft(lab, None, text, draft([claim_at("Около 21:10 я зашла в лабораторию", t="21:10")]))
    assert res.errors == [] and res.draft.claims == []
    assert "около" in res.draft.unresolved[0].reason


def test_draft_unknown_id_is_error_and_unresolved(lab):
    res, _ = g.guard_draft(lab, None, BELOV, draft([claim_at("В 18:30 я занёс Игорю Сергеевичу чай", placeId="kitchen")]))
    assert res.draft.claims == [] and any("kitchen" in e for e in res.errors)
    assert any("В 18:30" in u.quote for u in res.draft.unresolved)


def test_draft_invented_time_is_error(lab):
    res, _ = g.guard_draft(lab, None, BELOV, draft([claim_at("В 18:30 я занёс Игорю Сергеевичу чай", t="18:45")]))
    assert res.draft.claims == [] and any("18:45" in e for e in res.errors)


def test_draft_time_may_come_from_neighbouring_sentence(lab):
    data = draft([{"claim": {"kind": "throughout", "objectId": "belov", "placeId": "outside", "from": "19:40", "to": None},
                   "quote": "больше в тот вечер не возвращался"}])
    res, _ = g.guard_draft(lab, None, BELOV, data)
    assert res.errors == [] and len(res.draft.claims) == 1


def test_draft_time_outside_scene_goes_to_unresolved(lab):
    text = "В 23:50 я был дома."
    res, _ = g.guard_draft(lab, None, text, draft([claim_at("В 23:50 я был дома", placeId="outside", t="23:50")]))
    assert res.draft.claims == [] and "вне сцены" in res.draft.unresolved[0].reason


def test_draft_kind_not_extracted_from_statements(lab):
    data = draft([{"claim": {"kind": "clearance", "configId": "person_min", "openingId": "window_tilt", "conditionsConfirmed": True},
                   "quote": "В 18:30 я занёс Игорю Сергеевичу чай"}])
    res, _ = g.guard_draft(lab, None, BELOV, data)
    assert res.draft.claims == [] and any("clearance" in e for e in res.errors)


def test_draft_interval_order_checked_after_conversion(lab):
    text = "С 20:00 до 19:00 я был на посту."
    data = draft([{"claim": {"kind": "throughout", "objectId": "belov", "placeId": "lobby", "from": "20:00", "to": "19:00"},
                   "quote": "С 20:00 до 19:00 я был на посту"}])
    res, _ = g.guard_draft(lab, None, text, data)
    assert res.draft.claims == [] and res.errors


def test_draft_fake_unresolved_quote_is_error(lab):
    res, _ = g.guard_draft(lab, None, BELOV, draft([], [{"quote": "он что-то скрывал", "reason": "?"}]))
    assert any("дословно" in e for e in res.errors)


def test_draft_uncovered_sentences_are_not_lost(lab):
    res, _ = g.guard_draft(lab, None, BELOV, draft([claim_at("В 18:30 я занёс Игорю Сергеевичу чай")]))
    assert any("В 19:40" in u.quote for u in res.draft.unresolved)
    assert all(g.check_quote(BELOV, u.quote) == [] for u in res.draft.unresolved)


def test_draft_schema_error(lab):
    res, errors = g.guard_draft(lab, None, BELOV, {"claims": "нет"})
    assert res is None and errors


# --- дыры, найденные при перепроверке ---------------------------------------------------

SOMOVA = "Около 21:10 я зашла в лабораторию убираться. Игорь Сергеевич лежал на полу возле стремянки, стремянка была опрокинута. Я сразу побежала за охранником."


def test_draft_hedge_cut_off_from_quote_is_still_hedge(lab):
    """Модель отрезала «Около» от цитаты: цитата дословная, но оговорка должна сохраниться."""
    data = draft([{"claim": {"kind": "at", "objectId": "somova", "placeId": "lab", "t": "21:10"},
                   "quote": "21:10 я зашла в лабораторию убираться"}])
    res, _ = g.guard_draft(lab, "stmt_somova", SOMOVA, data)
    assert res.draft.claims == [] and "около" in res.draft.unresolved[0].reason


def test_draft_hedged_time_cannot_be_borrowed_by_other_sentence(lab):
    """Время «около 21:10» нельзя приклеить к утверждению из соседней фразы."""
    data = draft([{"claim": {"kind": "sometime", "objectId": "lebedev", "placeId": "lab_ladder", "from": "21:10", "to": "21:10"},
                   "quote": "Игорь Сергеевич лежал на полу возле стремянки"}])
    res, _ = g.guard_draft(lab, "stmt_somova", SOMOVA, data)
    assert res.draft.claims == [] and res.errors == []
    assert any("21:10" in u.reason and "около" in u.reason for u in res.draft.unresolved)


def test_draft_same_time_without_hedge_in_other_statement_is_fine(lab):
    """У Осипова «21:10» без оговорки: оговорка Сомовой на него не влияет."""
    text = lab.get("statements", "stmt_osipov").text
    data = draft([{"claim": {"kind": "throughout", "objectId": "osipov", "placeId": "lobby", "from": "19:00", "to": "21:10"},
                   "quote": "С 19:00 до 21:10 я был на посту на проходной"}])
    res, _ = g.guard_draft(lab, "stmt_osipov", text, data)
    assert res.errors == [] and len(res.draft.claims) == 1


def test_hedge_window_stops_at_sentence_boundary():
    text = "Около восьми я пил чай. В 20:05 я ушёл."
    assert g.hedges_around_quote(text, "В 20:05 я ушёл") == []
    assert g.hedged_clock_values(text) == {}
    assert g.hedges_around_quote("Было, кажется, 20:05, я ушёл.", "20:05, я ушёл") == ["кажется"]


@pytest.mark.parametrize("text", [
    "Игорь Сергеевич сидел за столом в момент удара.",
    "Брызги на уровне головы Игоря Сергеевича.",
    "Кружку принесла Нина Григорьевна.",
    "Рядом стоял Петрович.",
])
def test_role_catches_name_and_patronymic(lab, text):
    assert g.check_role(text, lab, "bpa")


@pytest.mark.parametrize("text", [
    "Источник брызг у рабочего стола, высота 1,13–1,17 м.",
    "Кирпич и штатив лежали рядом.",           # слово на -ич с заглавной в начале фразы — не отчество
    "Пятна на стене у стола.",
])
def test_role_patronymic_no_false_positive(lab, text):
    assert g.check_role(text, lab, "bpa") == []
