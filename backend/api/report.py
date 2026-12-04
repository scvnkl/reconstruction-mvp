"""Отчёт по делу в Markdown: дело, выводы экспертов, проверка показаний, матрица версий, проверки, ограничения, журнал.

Все числа — из алгоритмов (bpa, chem, verifier, ach, next_checks). Модель здесь не вызывается: толкование ИИ
берётся из журнала запусков, и только то, что принял страж. Каталог truth/ не читается.
"""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, Depends
from fastapi.responses import PlainTextResponse

from backend.agents import audit
from backend.agents.prompts import PROMPTS_DIR, load_prompt
from backend.api.deps import case_or_404, get_settings, get_storage
from backend.api.experts import _chem_results
from backend.config import Settings
from backend.experts import bpa
from backend.experts import physics as ph
from backend.rules.ach import build_matrix
from backend.rules.events import build_report as physics_report
from backend.rules.next_checks import rank_checks
from backend.rules.verifier import RuleContext, check_claim
from backend.storage import Storage
from contracts import Case, CaseState, Result, t_to_clock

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
TEST = {
    "kastle_meyer": "Кастле — Майера",
    "luminol": "люминол",
    "leucomalachite_green": "лейкомалахитовый зелёный",
    "tetramethylbenzidine": "тетраметилбензидин",
}
PRESUMPTIVE = {"positive": "положительная", "negative": "отрицательная", "inconclusive": "неоднозначная",
               "conflict": "результаты расходятся", "none": "проб нет"}
VERDICT = {"match": "совпадает", "possible": "возможно", "not_detected": "не обнаружено"}
EVENT = {
    "thread_created": "протянута нить", "thread_updated": "решение по нити", "thread_deleted": "нить удалена",
    "threads_proposed": "ИИ предложил нити", "hypotheses_saved": "сохранены версии",
    "clarifications_saved": "сохранены утверждения",
}


# --- подписи ---------------------------------------------------------------------------


def _cell(text: Any) -> str:
    """Текст в ячейке таблицы Markdown: без переводов строк и с экранированной чертой."""
    return str(text).replace("\n", " ").replace("|", "\\|")


def _num(v: float, digits: int = 0) -> str:
    s = f"{v:,.{digits}f}".replace(",", "\u00a0").replace(".", ",")
    return s.replace("-", "−")


class Names:
    def __init__(self, case: Case):
        self.case = case
        self.by_id: dict[str, Any] = {k: item for k, (_, item) in case.index().items()}

    def __call__(self, id_: str | None) -> str:
        if id_ is None:
            return "—"
        item = self.by_id.get(id_)
        label = getattr(item, "label", None) or getattr(item, "title", None)
        return label.split(",")[0].strip() if label else id_

    def clock(self, t: int | float) -> str:
        try:
            return t_to_clock(self.case, int(t))
        except ValueError:
            return f"{int(t)} с"

    def sources(self, ids: list[str]) -> str:
        """Материалы со ссылкой на оригинал: из отчёта до файла — один клик."""
        out = []
        for i in dict.fromkeys(ids):
            s = self.by_id.get(i)
            asset = getattr(s, "asset", None)
            name = f"{self(i)} (`{i}`)"
            out.append(f"[{name}](/api/cases/{self.case.id}/media/{asset})" if asset else name)
        return ", ".join(out) if out else "—"

    def claim(self, c: Any) -> str:
        n = self
        k = c.kind
        if k == "at":
            return f"{n(c.objectId)}: {n(c.placeId)} в {n.clock(c.t)}"
        if k == "throughout":
            return f"{n(c.objectId)}: всё время {n.clock(c.from_)}–{n.clock(c.to)} — {n(c.placeId)}"
        if k == "sometime":
            return f"{n(c.objectId)}: хотя бы раз {n.clock(c.from_)}–{n.clock(c.to)} — {n(c.placeId)}"
        if k == "no_entry":
            return f"{n(c.checkpointId)}: никто не вошёл {n.clock(c.from_)}–{n.clock(c.to)}"
        if k == "clearance":
            cond = "условия подтверждены" if c.conditionsConfirmed else "условия не подтверждены"
            return f"{n(c.configId)} проходит через {n(c.openingId)} ({cond})"
        if k == "blood_origin":
            where = f" в зоне «{n(c.placeId)}»" if c.placeId else ""
            return f"{n(c.patternId)}: источник{where} на высоте {_num(c.heightMm[0])}–{_num(c.heightMm[1])} мм"
        if k == "drip_direction":
            return f"{n(c.patternId)}: след ведёт из зоны «{n(c.fromPlaceId)}» в зону «{n(c.toPlaceId)}»"
        if k == "substance_present":
            return f"{n(c.sampleId)}: есть вещество {c.substanceId}"
        if k == "presumptive_test":
            return f"{n(c.sampleId)}: проба {TEST.get(c.test, c.test)} положительная"
        return k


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
                 events: list[dict[str, Any]], now: datetime | None = None) -> str:
    n = Names(case)
    rules = RuleContext()
    limits: list[str] = []
    stamp = (now or datetime.now(timezone.utc)).strftime("%Y-%m-%d %H:%M UTC")
    lines = [
        f"# Отчёт: {case.title}",
        "",
        f"Дело `{case.id}`. Сформирован {stamp}. Числа посчитаны алгоритмами; статусы: факт, вычислено, гипотеза, неизвестно.",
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
        *_checks_section(state),
        *_limits_section(case, limits),
        *_journal_section(settings, runs, events),
    ]
    return "\n".join(lines).rstrip() + "\n"


@router.get("/report", response_class=PlainTextResponse)
def get_report(case_id: str, storage: Storage = Depends(get_storage),
               settings: Settings = Depends(get_settings)) -> PlainTextResponse:
    case = case_or_404(storage, case_id)
    state = storage.load_state(case_id)
    text = build_report(case, state, settings, audit.read_runs(settings.var_dir, case_id), storage.read_events(case_id))
    return PlainTextResponse(text, media_type="text/markdown; charset=utf-8",
                             headers={"Content-Disposition": f'inline; filename="{case_id}-report.md"'})
