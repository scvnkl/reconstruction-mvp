// Подписи статусов и утверждений для панелей. Время — из секунд дела через clockAt, числа не пересчитываются.
import type { Case, Clarification, Result } from "../types/generated";
import { clockAt } from "../scene/units.ts";

export type ResultStatus = Result["status"];
export type FindingStatus = "fact" | "computed" | "hypothesis" | "unknown";
export type Mark = "C" | "I" | "?";
export type Claim = Clarification["claim"];

/** Тон задаёт рисунок значка, текст — смысл: статус читается и без цвета. */
export type Tone = "ok" | "bad" | "unknown" | "conflict" | "info";

export const RESULT: Record<ResultStatus, { text: string; tone: Tone }> = {
  supported: { text: "подтверждено", tone: "ok" },
  contradicted: { text: "противоречит", tone: "bad" },
  unknown: { text: "неизвестно", tone: "unknown" },
  source_conflict: { text: "материалы спорят", tone: "conflict" },
  clearance_available: { text: "зазор есть", tone: "ok" },
};

export const FINDING: Record<FindingStatus, { text: string; tone: Tone }> = {
  fact: { text: "факт", tone: "ok" },
  computed: { text: "вычислено", tone: "info" },
  hypothesis: { text: "гипотеза", tone: "conflict" },
  unknown: { text: "неизвестно", tone: "unknown" },
};

export const MARK: Record<Mark, { text: string; tone: Tone }> = {
  C: { text: "согласуется", tone: "ok" },
  I: { text: "опровергает", tone: "bad" },
  "?": { text: "не проверено", tone: "unknown" },
};

/** Итог физики события версии: возможно ли так физически (не вероятность версии). */
export const PHYS_VERDICT: Record<"consistent" | "gaps" | "inconsistent", { text: string; tone: Tone }> = {
  consistent: { text: "физически возможно", tone: "ok" },
  gaps: { text: "не хватает данных", tone: "unknown" },
  inconsistent: { text: "физически не согласуется", tone: "bad" },
};

/** Механизм травмы словами (как на сервере, backend/rules/events.py). */
export const MECHANISM: Record<string, string> = {
  trip: "споткнулся и упал вперёд",
  slip: "поскользнулся и упал навзничь",
  misstep: "оступился на ступенях",
  fall_from_height: "упал с высоты (стремянка)",
  push: "толкнули, упал",
  collapse: "потерял сознание и упал",
  strike_standing: "удар по голове стоящему",
  strike_sitting: "удар по голове сидящему",
  strike_lying: "удар по голове лежащему",
};

/** Итог сверки версии с уликами — у алгоритма и у ИИ одни и те же слова. */
export const REVIEW_VERDICT: Record<"consistent" | "gaps" | "inconsistent", { text: string; tone: Tone }> = {
  consistent: { text: "согласуется с уликами", tone: "ok" },
  gaps: { text: "не хватает данных", tone: "unknown" },
  inconsistent: { text: "не согласуется с уликами", tone: "bad" },
};

/** На чём стоит проверка физики: улики (брызги, наблюдения) или только слова самой версии. */
export const PHYS_BASIS: Record<"evidence" | "version", string> = {
  evidence: "по уликам",
  version: "по словам версии",
};

export const TEST: Record<string, string> = {
  kastle_meyer: "Кастле — Майера",
  luminol: "люминол",
  leucomalachite_green: "лейкомалахитовый зелёный",
  tetramethylbenzidine: "тетраметилбензидин",
};

export const PRESUMPTIVE: Record<string, string> = {
  positive: "положительная",
  negative: "отрицательная",
  inconclusive: "неоднозначная",
  conflict: "результаты расходятся",
  none: "проб нет",
};

export const VERDICT: Record<string, string> = { match: "совпадает", possible: "возможно", not_detected: "не обнаружено" };

export const SOURCE_TYPE: Record<string, string> = {
  photo: "фото",
  video: "видео",
  log: "журнал",
  document: "документ",
  measurement: "замер",
  reference: "справка",
  lab: "лаборатория",
  statement: "показания",
  scan: "скан",
  other: "материал",
};

/** Имя записи дела по ID: «Белов А. Д.» вместо «belov». Неизвестный ID возвращается как есть. */
export function nameOf(c: Case, id: string | null | undefined): string {
  if (!id) return "—";
  const lists = [c.objects, c.places, c.checkpoints, c.configs, c.openings, c.patterns, c.samples, c.sources] as { id: string; label: string }[][];
  for (const list of lists) {
    const hit = list.find((x) => x.id === id);
    if (hit) return hit.label.split(",")[0].trim();
  }
  // у показаний и лабораторных результатов своего имени нет: называем их материалом, из которого они взяты
  const via = c.statements.find((x) => x.id === id)?.sourceId ?? c.labResults.find((x) => x.id === id)?.sourceId;
  if (via) return nameOf(c, via);
  return id;
}

/** Утверждение по-русски: «Белов А. Д.: вне здания в 19:40». */
export function describeClaim(c: Case, cl: Claim): string {
  const n = (id: string | null | undefined) => nameOf(c, id);
  const t = (s: number) => clockAt(c.startClock, s);
  switch (cl.kind) {
    case "at":
      return `${n(cl.objectId)}: ${n(cl.placeId)} в ${t(cl.t)}`;
    case "throughout":
      return `${n(cl.objectId)}: всё время ${t(cl.from)}–${t(cl.to)} — ${n(cl.placeId)}`;
    case "sometime":
      return `${n(cl.objectId)}: хотя бы раз ${t(cl.from)}–${t(cl.to)} — ${n(cl.placeId)}`;
    case "no_entry":
      return `${n(cl.checkpointId)}: никто не вошёл ${t(cl.from)}–${t(cl.to)}`;
    case "clearance":
      return `${n(cl.configId)} проходит через ${n(cl.openingId)}${cl.conditionsConfirmed ? "" : " (условия не подтверждены)"}`;
    case "blood_origin":
      return `${n(cl.patternId)}: источник${cl.placeId ? ` в зоне «${n(cl.placeId)}»` : ""} на высоте ${num(cl.heightMm[0])}–${num(cl.heightMm[1])} мм`;
    case "drip_direction":
      return `${n(cl.patternId)}: след ведёт из зоны «${n(cl.fromPlaceId)}» в зону «${n(cl.toPlaceId)}»`;
    case "substance_present":
      return `${n(cl.sampleId)}: есть вещество ${cl.substanceId}`;
    case "presumptive_test":
      return `${n(cl.sampleId)}: проба ${TEST[cl.test] ?? cl.test} положительная`;
  }
}

/** Число по-русски: запятая, неразрывный пробел между тысячами, минус «−». */
export function num(v: number, digits = 0): string {
  return v
    .toLocaleString("ru-RU", { minimumFractionDigits: digits, maximumFractionDigits: digits })
    .replace("-", "−");
}
