"""Отчёт по делу в Markdown: дело, выводы экспертов, проверка показаний, матрица версий, проверки, ограничения, журнал.

Все числа — из алгоритмов (bpa, chem, verifier, ach, next_checks). Модель здесь не вызывается: толкование ИИ
берётся из журнала запусков, и только то, что принял страж. Каталог truth/ не читается.
"""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, Depends, Query
from fastapi.responses import PlainTextResponse

from backend.agents import audit
from backend.agents.prompts import PROMPTS_DIR, load_prompt
from backend.api.deps import case_or_404, get_settings, get_storage
from backend.api.analysis import version_reviews
from backend.api.experts import _chem_results
from backend.api.names import TEST, Names, _num
from backend.config import Settings
from backend.experts import bpa
from backend.evidence import evidence_markers, marker_shape, marker_support
from backend.experts import physics as ph
from backend.regions import SUPPORT_RU, Standard, standard as get_standard
from backend.rules.ach import build_matrix
from backend.rules.events import build_report as physics_report
from backend.rules.next_checks import rank_checks
from backend.rules.verifier import RuleContext, check_claim
from backend.simulate import ScenarioError, simulate
from backend.storage import Storage
from contracts import Case, CaseState, Result
from contracts.models import Region

router = APIRouter(prefix="/api/cases/{case_id}")

STATUS = {
    "supported": "подтверждено",
    "contradicted": "противоречит",
    "unknown": "неизвестно",
    "source_conflict": "материалы спорят",
    "clearance_available": "зазор есть",
}
FINDING = {"fact": "факт", "computed": "вычислено", "hypothesis": "гипотеза", "unknown": "неизвестно"}
MARK = {"C": "C — согласуется", "I": "I — опровергает", "?": "? — не проверено"}
PRESUMPTIVE = {"positive": "положительная", "negative": "отрицательная", "inconclusive": "неоднозначная",
               "conflict": "результаты расходятся", "none": "проб нет"}
VERDICT = {"match": "совпадает", "possible": "возможно", "not_detected": "не обнаружено"}
EVENT = {
    "thread_created": "протянута нить", "thread_updated": "решение по нити", "thread_deleted": "нить удалена",
    "threads_proposed": "ИИ предложил нити", "hypotheses_saved": "сохранены версии",
    "clarifications_saved": "сохранены утверждения", "furniture_moved": "переставлена мебель",
    "scenario_saved": "сохранён сценарий событий", "scenario_deleted": "удалён сценарий событий",
    "mark_added": "поставлена метка улики", "mark_changed": "изменена метка улики", "mark_deleted": "удалена метка улики",
}


# --- подписи ---------------------------------------------------------------------------


def _cell(text: Any) -> str:
    """Текст в ячейке таблицы Markdown: без переводов строк и с экранированной чертой."""
    return str(text).replace("\n", " ").replace("|", "\\|")


# --- разделы ---------------------------------------------------------------------------


def _case_section(case: Case, n: Names) -> list[str]:
    out = ["## 1. Дело", "", case.summary or "", ""]
    if case.disclaimer:
        out += [f"> {case.disclaimer}", ""]
    end = f", до {n.clock(case.durationS)}" if case.durationS else ""
    people = [o for o in case.objects if o.kind == "person"]
    out += [
        f"- Начало отсчёта: {case.startClock[:5]}{end}.",
        f"- Люди: {', '.join(o.label for o in people) or '—'}.",
        f"- Материалов: {len(case.sources)}, наблюдений: {len(case.observations)}, показаний: {len(case.statements)}.",
        "",
        "### Материалы",
        "",
        "| ID | Материал | Тип | Надёжность | Оговорка | Оригинал |",
        "|---|---|---|---|---|---|",
    ]
    for s in case.sources:
        link = f"[открыть](/api/cases/{case.id}/media/{s.asset})" if s.asset else "—"
        out.append(f"| `{s.id}` | {_cell(s.label)} | {s.type} | {_num(s.reliabilityWeight, 1)} | {_cell(s.caveat or '—')} | {link} |")
    return out + [""]


def _bpa_section(case: Case, n: Names, limits: list[str]) -> list[str]:
    out = ["### Следы крови (алгоритм)", ""]
    if not case.patterns:
        return out + ["Узоров брызг в деле нет.", ""]
    for p in case.patterns:
        src = n.sources([s for s in [p.sourceId, *[x.sourceId for x in case.stains if x.patternId == p.id]] if s])
        try:
            if p.kind == "impact":
                r = bpa.solve_origin(case, p.id)
                m, lo, hi = r.medianMm, r.p5Mm, r.p95Mm
                out += [
                    f"**{n(p.id)}** (`{p.id}`), пятен: {len(r.stainIds)}, метод: {r.method}, выборок: {r.samples}, seed {r.seed}.",
                    "",
                    f"- **вычислено** — область происхождения (медиана): X {_num(m[0])}, высота {_num(m[1])}, Z {_num(m[2])} мм.",
                    f"- **вычислено** — 5–95 %: X {_num(lo[0])}…{_num(hi[0])}, Z {_num(lo[2])}…{_num(hi[2])} мм; "
                    f"высота {_num(r.heightRangeMm[0])}–{_num(r.heightRangeMm[1])} мм.",
                    f"- Число обусловленности {_num(r.conditionNumber, 1)}, СКО расстояний до линий {_num(r.rmsLineDistanceMm, 1)} мм.",
                    f"- Материалы: {src}.",
                    "",
                    "| Пятно | Угол α, ° | Диапазон α, ° | До линии, мм |",
                    "|---|---|---|---|",
                ]
                out += [f"| `{a.stainId}` | {_num(a.alphaDeg, 1)} | {_num(a.alphaRangeDeg[0], 1)}–{_num(a.alphaRangeDeg[1], 1)} "
                        f"| {_num(a.lineDistanceMm, 1)} |" for a in r.angles]
                out.append("")
                limits += [f"{n(p.id)}: {w}" for w in r.warnings]
            else:
                d = bpa.drip_direction(case, p.id)
                out += [
                    f"**{n(p.id)}** (`{p.id}`), капель: {len(d.stainIds)}.",
                    "",
                    f"- **вычислено** — направление следа: {_num(d.angleDegFromX)}° от оси X, "
                    f"согласованность R = {_num(d.resultantLength, 2)}.",
                    f"- Материалы: {src}.",
                    "",
                ]
        except ValueError as e:
            out += [f"**{n(p.id)}**: **неизвестно** — {e}", ""]
            limits.append(f"{n(p.id)}: {e}")
    return out


def _chem_section(case: Case, n: Names, limits: list[str]) -> list[str]:
    out = ["### Химия (алгоритм)", ""]
    if not case.samples:
        return out + ["Образцов в деле нет.", ""]
    for s in case.samples:
        labs = [r.sourceId for r in case.labResults if r.sampleId == s.id and r.sourceId]
        out += [f"**{n(s.id)}** (`{s.id}`). Материалы: {n.sources(list(dict.fromkeys(labs)))}.", ""]
        try:
            match, presumptive = _chem_results(case, s.id)
        except (ValueError, FileNotFoundError) as e:
            out += [f"- **неизвестно** — {e}", ""]
            continue
        if match and match.hits:
            out += ["| Вещество (топ-3) | Сходство | Вывод |", "|---|---|---|"]
            out += [f"| {_cell(h.name)} | {_num(h.score, 3)} | {VERDICT.get(h.verdict, h.verdict)} |" for h in match.hits[:3]]
            out.append("")
        if match and match.libraryNote:
            limits.append(f"{n(s.id)}: {match.libraryNote}")
        for pr in presumptive:
            out.append(f"- **вычислено** — проба {TEST.get(pr.test, pr.test)}: {PRESUMPTIVE.get(pr.result, pr.result)}. {pr.meaning}")
            if pr.falsePositives:
                limits.append(f"{n(s.id)}, {TEST.get(pr.test, pr.test)}: ложноположительно бывает от: {', '.join(pr.falsePositives)}"
                              + (f"; подтвердить: {', '.join(pr.confirmWith)}" if pr.confirmWith else ""))
        if not (match and match.hits) and not presumptive:
            out.append("- Проверенных лабораторных записей нет.")
        out.append("")
    return out


def _ai_section(runs: list[dict[str, Any]], n: Names) -> list[str]:
    out = ["### Толкование ИИ", ""]
    accepted: dict[str, dict[str, Any]] = {}
    for r in runs:
        if r.get("final") and r.get("outcome") == "accepted" and r.get("agent") in ("bpa", "chem"):
            accepted[r["agent"]] = r  # последний принятый ответ каждого эксперта
    if not accepted:
        return out + ["Модель не запускалась или страж не принял её ответы: в отчёте только результаты алгоритмов (ручной режим).", ""]
    for agent, r in accepted.items():
        title = "Следы крови" if agent == "bpa" else "Химия"
        out += [f"**{title}** — модель {r.get('model')}, промпт {r.get('promptVersion')}, страж: принято.", ""]
        for f in (r.get("response") or {}).get("findings", []):
            cites = n.sources([c for c in f.get("citations", []) if c in n.by_id])
            out.append(f"- **{FINDING.get(f.get('status'), f.get('status'))}** — {f.get('text')} ({cites})")
        out.append("")
    return out


def _claims_section(case: Case, state: CaseState, n: Names, rules: RuleContext) -> list[str]:
    out = ["## 3. Проверка показаний", ""]
    if not state.clarifications:
        return out + ["Утверждения из показаний ещё не приняты: таблица появится после «Проверить» на панели показаний.", ""]
    rows: list[tuple[Any, Result]] = [(c, check_claim(case, c.claim, rules)) for c in state.clarifications]
    out += ["| № | Кто | Цитата | Утверждение | Статус | Причина | Материалы |", "|---|---|---|---|---|---|---|"]
    for i, (c, r) in enumerate(rows, 1):
        who = n(next((s.speakerId for s in case.statements if s.id == c.statementId), None)) if c.statementId else "—"
        out.append(f"| {i} | {_cell(who)} | «{_cell(c.quote)}» | {_cell(n.claim(c.claim))} | **{STATUS[r.status]}** "
                   f"| {_cell(r.reason)} | {n.sources(r.sourceIds)} |")
    bad = [(c, r) for c, r in rows if r.status in ("contradicted", "source_conflict")]
    out += ["", "### Противоречия", ""]
    if not bad:
        out.append("Противоречий не найдено.")
    for c, r in bad:
        out.append(f"- «{c.quote}» — **{STATUS[r.status]}**: {r.reason} Материалы: {n.sources(r.sourceIds)}.")
    return out + [""]


def _ach_section(case: Case, state: CaseState, n: Names, rules: RuleContext) -> list[str]:
    out = ["## 4. Матрица версий", ""]
    if not state.hypotheses:
        return out + ["Версий пока нет: их предлагает детектив или вносит эксперт.", ""]
    m = build_matrix(case, state.hypotheses, rules)
    hyp = {h.id: h for h in state.hypotheses}
    best = None if m.tie or not m.ranking else m.ranking[0]
    out += ["| Версия | Несовместимо | Счёт | Место |", "|---|---|---|---|"]
    for place, hid in enumerate(m.ranking, 1):
        row = next(r for r in m.rows if r.hypothesisId == hid)
        tag = " — **наименее опровергнутая**" if hid == best else ""
        out.append(f"| {hid}: {_cell(hyp[hid].title)} | {row.inconsistent} | {_num(row.score, 1)} | {place}{tag} |")
    if m.tie:
        out.append("\nПервые места делят несколько версий: наименее опровергнутую выделить нельзя.")
    out += ["", "Счёт — сумма весов несовместимых улик; чем меньше, тем меньше версию опровергают материалы.", ""]
    out += ["| Версия | Предсказание | Ожидание | Отметка | Причина | Материалы |", "|---|---|---|---|---|---|"]
    for row in m.rows:
        preds = {p.id: p for p in hyp[row.hypothesisId].predictions}
        for cell in row.cells:
            p = preds[cell.predictionId]
            expect = "верно" if p.expect else "неверно"
            out.append(f"| {row.hypothesisId} | `{p.id}` {_cell(n.claim(p.claim))} | {expect} | **{MARK[cell.mark]}** "
                       f"| {_cell(cell.result.reason)} | {n.sources(cell.result.sourceIds)} |")
    return out + [""]


PHYS_VERDICT = {"consistent": "физически возможно", "gaps": "возможно, но не хватает данных", "inconsistent": "физически не согласуется"}
PHYS_BASIS = {"evidence": "по уликам", "version": "по словам версии"}


def _physics_section(case: Case, state: CaseState, n: Names) -> list[str]:
    """Физика события каждой версии: механизм, проверки правдоподобия и что говорят улики без всякой версии."""
    out = ["### Физика события (алгоритм)", ""]
    rep = physics_report(case, state.hypotheses)
    if rep.facts:
        out += ["По уликам, без версий:", ""]
        out += [f"- {f.text}" for f in rep.facts]
        out.append("")
    if not rep.plans:
        return out
    hyp = {h.id: h for h in state.hypotheses}
    out += ["| Версия | Механизм | Итог | Что не сходится или не хватает |", "|---|---|---|---|"]
    for p in rep.plans:
        how = p.mechanismLabel + ("" if p.explicit else " (выведен сервером)") if p.mechanism else "не определён"
        weak = [c.label for c in p.checks if c.status != "supported"]
        out.append(f"| {p.hypothesisId}: {_cell(hyp[p.hypothesisId].title)} | {_cell(how)} | **{PHYS_VERDICT[p.verdict]}** "
                   f"| {_cell(', '.join(weak) or '—')} |")
    out += ["", "| Версия | Проверка | Итог | Основание | Почему | Материалы |", "|---|---|---|---|---|---|"]
    for p in rep.plans:
        for c in p.checks:
            out.append(f"| {p.hypothesisId} | {c.label} | **{STATUS[c.status]}** | {PHYS_BASIS[c.basis]} | {_cell(c.reason)} "
                       f"| {n.sources(c.sourceIds)} |")
    out += ["", "«По уликам» — проверено расчётом брызг и наблюдениями; «по словам версии» — версия так утверждает, "
            f"физика говорит лишь, возможно ли это. Модель тела — средний взрослый ({ph.BODY.mass:.0f} кг, "
            f"{ph.BODY.stature:.2f} м)".replace(".", ",") + ".", ""]
    return out


REVIEW_VERDICT = {"consistent": "согласуется с уликами", "gaps": "не хватает данных", "inconsistent": "не согласуется с уликами"}


def _review_section(case: Case, state: CaseState) -> list[str]:
    """Итог сверки каждой версии с уликами — алгоритм: матрица и физика вместе. Мнение ИИ сюда не входит: это подсказка."""
    out = ["### Сверка версий с уликами (алгоритм)", "", "| Версия | Слова криминалиста | Итог | Расхождений |", "|---|---|---|---|"]
    hyp = {h.id: h for h in state.hypotheses}
    reviews = version_reviews(case, state.hypotheses)
    for r in reviews:
        out.append(f"| {r.hypothesisId}: {_cell(r.title)} | {_cell(hyp[r.hypothesisId].narrative or '—')} "
                   f"| **{REVIEW_VERDICT[r.server.verdict]}** | {len(r.server.wrong)} |")
    out.append("")
    for r in reviews:
        if r.server.wrong:
            out += [f"Где версия {r.hypothesisId} расходится с уликами:", ""]
            out += [f"- {w.text}" for w in r.server.wrong]
            out.append("")
    return out + ["«Согласуется» ставится, только если что-то подтверждено материалами, а не словами версии. "
                  "Мнение ИИ-детектива — в интерфейсе, по кнопке «Спросить ИИ»; в отчёт оно не входит.", ""]


SIM_VERDICT = {"consistent": "физически возможно", "gaps": "возможно, есть что уточнить", "inconsistent": "физически не сходится"}
STEP_RU = {"move": "передвинули", "throw": "бросили", "topple": "опрокинули"}


def _scenarios_section(case: Case, state: CaseState) -> list[str]:
    """Сценарии событий с предметами: расчёт сервера по каждому шагу. Сценарий ИИ — с пометкой «предложен»."""
    out = ["### События с предметами (сценарии, алгоритм)", ""]
    for sc in state.scenarios:
        who = "ИИ, предложен" if sc.origin == "ai" and sc.status == "proposed" else ("ИИ" if sc.origin == "ai" else "эксперт")
        try:
            r = simulate(case, sc)
        except ScenarioError as e:
            out += [f"**{_cell(sc.title)}** ({who}): не рассчитан — {e}.", ""]
            continue
        out += [f"**{_cell(sc.title)}** ({who}): **{SIM_VERDICT[r.verdict]}**.", "",
                "| Шаг | С, с | Что | Итог | Проверки |", "|---|---|---|---|---|"]
        for st in r.steps:
            checks = "; ".join(f"{c.label}: {c.reason}" for c in st.checks)
            out.append(f"| {st.stepId} | {_num(st.startS, 1)} | «{_cell(st.objectLabel)}» {STEP_RU[st.kind]} "
                       f"| {_cell(st.summary)} | {_cell(checks)} |")
        out.append("")
    return out + ["Масса предметов оценена по виду и габаритам; отскок после падения не считается.", ""]


def _where(std: Standard, case: Case, p: tuple[float, float, float]) -> str:
    x, y, z = p
    return f"{std.length(x)} вправо, {std.length(z)} вниз; высота {std.length(y)}"


def _support_text(case: Case, support: str, ref: str | None) -> str:
    f = case.get("furniture", ref) if ref else None
    if f is not None:
        return f"«{_cell(f.label)}», {'сверху' if support == 'surface' else 'сбоку'}"
    return SUPPORT_RU[support]


def _evidence_sources(case: Case, item_id: str, std: Standard) -> str:
    obj = case.get("objects", item_id)
    ids = list(obj.sourceIds) if obj is not None else []
    if not ids:
        return "—"
    by_id = {s.id: s for s in case.sources}
    if std.code == "eu":
        return "; ".join(f"{_cell(by_id[i].label)} (`{(by_id[i].sha256 or '')[:16] or 'без хэша'}`)" for i in ids if i in by_id)
    return ", ".join(_cell(by_id[i].label) for i in ids if i in by_id)


def _evidence_section(case: Case, std: Standard, num: int) -> list[str]:
    out = [f"## {num}. {std.evidence_title}", ""]
    markers = evidence_markers(case)
    if not markers:
        return out + ["Меток улик в деле нет.", ""]
    out += ["| " + " | ".join(std.evidence_cols) + " |", "|" + "---|" * len(std.evidence_cols)]
    for m in markers:
        sup, ref = marker_support(case, m.pointMm)
        shape = std.sticker if marker_shape(sup) == "sticker" else std.tent
        out.append(f"| {m.number} | {_cell(m.label)} | {_where(std, case, m.pointMm)} | {_support_text(case, sup, ref)} "
                   f"| {shape} | {_evidence_sources(case, m.id, std)} |")
    out += ["", *[f"- {x}" for x in std.notes],
            "- Точка отсчёта — левый верхний угол плана комнаты; «вниз» — от верхней стены плана.", ""]
    return out


def _annex_section(case: Case, std: Standard, num: int, stamp: datetime) -> list[str]:
    out = [f"## {num}. {std.annexes_title}", ""]
    markers = evidence_markers(case)
    photos = [s for s in case.sources if s.type in ("photo", "video")]
    if std.code == "us":
        out += ["| Item # | Передал (Released by) | Принял (Received by) | Дата и время | Цель (Purpose) |", "|---|---|---|---|---|"]
        out += [f"| {m.number} |  |  |  |  |" for m in markers] or ["| — |  |  |  |  |"]
        return out + ["", "Каждую передачу предмета записывают строкой: кто отдал, кто принял, когда и зачем.", ""]
    if std.code == "eu":
        out += ["- Материалы прослеживаются по SHA-256, который сервер посчитал при загрузке:", ""]
        out += [f"  - `{s.id}` {_cell(s.label)}: `{s.sha256}`" for s in case.sources if s.sha256] or ["  - загруженных файлов нет"]
        out += ["", "- Методы: расчёт брызг (фиксированный seed), проверка показаний правилами, физика событий — детерминированно; "
                "одинаковый вход даёт одинаковые числа.",
                "- Неопределённость: для области происхождения указан разброс 5–95 %, для физики — диапазоны «от и до».",
                f"- Журнал осмотра (Scene Examination Log): раздел «Журнал», отчёт сформирован {std.date(stamp)} {std.time(stamp)} UTC.",
                ""]
        return out
    out += ["- Схема места происшествия: «Место происшествия» → «План», масштаб и номера табличек — те же, что в перечне."]
    if photos:
        out += ["- Фототаблица:", ""]
        for i, s in enumerate(photos, 1):
            when = s.capturedAt[:16].replace("T", " ") if s.capturedAt else "время съёмки неизвестно"
            out.append(f"  {i}. {_cell(s.label)} — {when}")
        out.append("")
    else:
        out += ["- Фототаблица: фото в материалах дела нет.", ""]
    if any(f.scan for f in case.furniture):
        out += ["- Технические средства: сканер помещения iPad (LiDAR, RoomPlan), программа «Нить».", ""]
    return out


def _signatures_section(std: Standard, num: int) -> list[str]:
    return [f"## {num}. {std.signatures_title}", "", f"> {std.disclaimer}", "", *[f"{x}  " for x in std.signatures], ""]


def _checks_section(state: CaseState) -> list[str]:
    out = ["## 5. Что проверить дальше", ""]
    ranked = rank_checks(state.hypotheses, state.checks)
    if not ranked:
        return out + ["Проверок пока нет.", ""]
    checks = {c.id: c for c in state.checks}
    out += ["| Проверка | Различает пар | Пары версий | Исходы по версиям |", "|---|---|---|---|"]
    for r in ranked:
        c = checks[r.checkId]
        pairs = ", ".join(f"{a}–{b}" for a, b in r.pairs) or "не различает"
        outcomes = "; ".join(f"{h}: {c.options[i] if i is not None else 'не предсказывает'}" for h, i in c.outcomes.items())
        out.append(f"| {r.checkId}: {_cell(r.label)} | {r.diagnosticity} | {pairs} | {_cell(outcomes)} |")
    return out + [""]


def _limits_section(case: Case, limits: list[str]) -> list[str]:
    out = ["## 6. Ограничения", ""]
    out += [f"- {_cell(s.label)}: {s.caveat}" for s in case.sources if s.caveat]
    out += [f"- {x}" for x in limits]
    out += [
        "- Отдельные наблюдения не доказывают, что человек находился где-то непрерывно: «всё время» не бывает подтверждено.",
        "- Отсутствие записи не доказывает отсутствия события: «никто не входил» не бывает подтверждено.",
        "- Между наблюдениями положение людей неизвестно; шкала времени не дорисовывает движение.",
        "- Учтены только материалы, проверенные человеком (`reviewed`), и записи с известным временем.",
    ]
    return out + [""]


def _journal_section(settings: Settings, runs: list[dict[str, Any]], events: list[dict[str, Any]]) -> list[str]:
    out = ["## 7. Журнал", ""]
    mode = {"off": "выключена (ручной режим)", "cache": "только кэш", "live": "включена"}.get(settings.llm_mode, settings.llm_mode)
    prompts = ", ".join(load_prompt(p.stem).version for p in sorted(PROMPTS_DIR.glob("*.md")))
    s = audit.guard_summary(runs)
    out += [
        f"- Модель: {settings.llm_model}, режим: {mode}.",
        f"- Версии промптов: {prompts}.",
        f"- Запросов к агентам: {s['requests']}, вызовов модели: {s['modelCalls']}, из кэша: {s['fromCache']}; "
        f"страж отклонил первую попытку: {s['rejectedBeforeRetry']}, после повтора: {s['rejectedAfterRetry']}.",
        "",
    ]
    if runs:
        out += ["| Агент | Модель | Промпт | Попытка | Страж | Итог |", "|---|---|---|---|---|---|"]
        for r in runs[-20:]:
            guard = "принят" if (r.get("guard") or {}).get("passed") else "отклонён"
            out.append(f"| {r.get('agent')} | {r.get('model')} | {r.get('promptVersion')} | {r.get('attempt')} | {guard} | {r.get('outcome')} |")
        out.append("")
    if events:
        out += ["Решения эксперта (последние 20):", ""]
        out += [f"- {e.get('ts', '')[:19].replace('T', ' ')} — {EVENT.get(e.get('action'), e.get('action'))}" for e in events[-20:]]
        out.append("")
    return out


def build_report(case: Case, state: CaseState, settings: Settings, runs: list[dict[str, Any]],
                 events: list[dict[str, Any]], now: datetime | None = None, standard: str = "ru") -> str:
    """Отчёт по форме региона: шапка, перечень улик, приложения и подписи — по стандарту, разбор 1–7 — общий."""
    n = Names(case)
    std = get_standard(standard)
    rules = RuleContext()
    limits: list[str] = []
    when = now or datetime.now(timezone.utc)
    lines = [
        f"# {std.title}",
        "",
        f"**{case.title}**. Форма: {std.original}. Регион: {std.name}.",
        "",
        f"Дело `{case.id}`. Сформирован {std.date(when)} {std.time(when)} UTC. Числа посчитаны алгоритмами; "
        "статусы: факт, вычислено, гипотеза, неизвестно.",
        "",
        f"> {std.basis}",
        "",
        *_case_section(case, n),
        "## 2. Выводы экспертов",
        "",
        *_bpa_section(case, n, limits),
        *_chem_section(case, n, limits),
        *_ai_section(runs, n),
        *_claims_section(case, state, n, rules),
        *_ach_section(case, state, n, rules),
        *(_physics_section(case, state, n) if state.hypotheses else []),
        *(_scenarios_section(case, state) if state.scenarios else []),
        *(_review_section(case, state) if state.hypotheses else []),
        *_checks_section(state),
        *_limits_section(case, limits),
        *_journal_section(settings, runs, events),
        *_evidence_section(case, std, 8),
        *_annex_section(case, std, 9, when),
        *_signatures_section(std, 10),
    ]
    return "\n".join(lines).rstrip() + "\n"


@router.get("/report", response_class=PlainTextResponse)
def get_report(case_id: str, standard: Region = Query("ru", description="региональный стандарт: ru, us, eu, cn"),
               storage: Storage = Depends(get_storage), settings: Settings = Depends(get_settings)) -> PlainTextResponse:
    case = case_or_404(storage, case_id)
    state = storage.load_state(case_id)
    text = build_report(case, state, settings, audit.read_runs(settings.var_dir, case_id), storage.read_events(case_id),
                        standard=standard)
    return PlainTextResponse(text, media_type="text/markdown; charset=utf-8",
                             headers={"Content-Disposition": f'inline; filename="{case_id}-report-{standard}.md"'})
