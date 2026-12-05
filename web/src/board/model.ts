// Модель пробковой доски: какие карточки висят, какие нити между ними, где что лежит.
// Чистые функции без React — их проверяют тесты model.test.ts.
import type { Case, CaseState, Thread } from "../types/generated";

export type CardType = "person" | "evidence" | "statement" | "result" | "hypothesis";
/** Цвет булавки: факт, вычислено, гипотеза ИИ, неизвестно. Подпись статуса всегда рядом с булавкой. */
export type PinStatus = "fact" | "computed" | "ai" | "unknown";
export type Glyph = "photo" | "log" | "document" | "measurement" | "reference" | "lab" | "item" | "pattern" | "sample" | "video" | "scan" | "other";

export interface BoardCard {
  id: string;
  type: CardType;
  /** Колонка начальной раскладки: люди → показания → улики (три подколонки) → результаты → версии. */
  column: number;
  title: string;
  /** Мелкая помета над заголовком: тип материала или вид карточки. */
  kicker: string;
  status: PinStatus;
  statusLabel: string;
  text?: string;
  glyph?: Glyph;
  /** Для карточек результата: чей расчёт показываем. */
  expert?: { kind: "bpa" | "drip" | "chem"; targetId: string };
  /** Карточки дела, которые эта карточка поглотила (например, фото узора брызг): нити к ним идут сюда. */
  absorbs?: string[];
}

export interface BoardThread extends Thread {
  /** Концы нити после слияния карточек (src_photo_wall → pat_wall_impact). */
  a: string;
  b: string;
  /** Нить нарисована доской (результат ← расчёт), в API её нет и тронуть её нельзя. */
  local?: boolean;
  /** Нить человека из состояния: её можно удалить. */
  own?: boolean;
}

export const STATUS_LABEL: Record<PinStatus, string> = {
  fact: "факт",
  computed: "вычислено",
  ai: "гипотеза ИИ",
  unknown: "неизвестно",
};

/** Как назвать карточку в подписи нити: у показания заголовок — имя говорящего, его нужно отличить от человека. */
export function cardName(card: BoardCard): string {
  return card.type === "statement" ? `показание: ${card.title}` : card.title;
}

export const KIND_LABEL: Record<Thread["kind"], string> = {
  relates: "связано",
  same_entity: "одно и то же лицо или предмет",
  same_place: "одно место",
  time_link: "связь по времени",
  derived_from: "получено из",
  supports: "подтверждает",
  contradicts: "противоречит",
};

const SOURCE_KICKER: Record<string, string> = {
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

export const COLUMN_TITLES = ["Люди", "Показания", "Улики", "", "", "Результаты", "Версии"];
export const EVIDENCE_PER_COLUMN = 6;

/** Короткое имя: «Белов А. Д., младший научный сотрудник» → «Белов А. Д.». */
export function shortName(label: string): string {
  const head = label.split(",")[0].trim();
  return head.length > 0 ? head : label;
}

/** Источник, который целиком описан одной карточкой (показание, узор, лабораторный результат), не висит отдельно. */
export function absorbedSources(c: Case): Map<string, string> {
  const owners = new Map<string, string[]>();
  const claim = (sourceId: string | null | undefined, cardId: string) => {
    if (!sourceId) return;
    owners.set(sourceId, [...(owners.get(sourceId) ?? []), cardId]);
  };
  c.statements.forEach((s) => claim(s.sourceId, s.id));
  c.patterns.forEach((p) => claim(p.sourceId, p.id));
  c.labResults.forEach((r) => claim(r.sourceId, r.id));
  const alias = new Map<string, string>();
  owners.forEach((cards, sourceId) => {
    if (cards.length === 1) alias.set(sourceId, cards[0]);
  });
  return alias;
}

const LAB_METHOD: Record<string, string> = {
  gcms: "ГХ-МС",
  presumptive: "предварительная проба",
};

export function buildCards(c: Case, state: CaseState): BoardCard[] {
  const alias = absorbedSources(c);
  const sourceById = new Map(c.sources.map((s) => [s.id, s]));
  const label = (id: string) => {
    const s = sourceById.get(id);
    if (s) return s.label;
    const o = c.objects.find((x) => x.id === id);
    return o?.label ?? id;
  };
  const absorbedBy = (cardId: string) => [...alias].filter(([, owner]) => owner === cardId).map(([src]) => src);
  const cards: BoardCard[] = [];

  for (const o of c.objects.filter((x) => x.kind === "person")) {
    // Личность не установлена — только у «неизвестного»: так это записано в деле, отождествляет эксперт.
    const unknown = /неизвестн/i.test(o.label);
    cards.push({
      id: o.id,
      type: "person",
      column: 0,
      title: shortName(o.label),
      text: o.label.includes(",") ? o.label.slice(o.label.indexOf(",") + 1).trim() : undefined,
      kicker: "человек",
      status: unknown ? "unknown" : "fact",
      statusLabel: unknown ? STATUS_LABEL.unknown : STATUS_LABEL.fact,
    });
  }

  for (const s of c.statements) {
    const speaker = c.objects.find((o) => o.id === s.speakerId);
    cards.push({
      id: s.id,
      type: "statement",
      column: 1,
      title: speaker ? shortName(speaker.label) : s.speakerId,
      kicker: "показание",
      text: s.text,
      status: "unknown",
      statusLabel: "не проверено",
      absorbs: absorbedBy(s.id),
    });
  }

  const evidence: BoardCard[] = [];
  for (const o of c.objects.filter((x) => x.kind === "item")) {
    evidence.push({ id: o.id, type: "evidence", column: 2, title: o.label, kicker: "предмет", glyph: "item", status: "fact", statusLabel: STATUS_LABEL.fact });
  }
  for (const p of c.patterns) {
    evidence.push({
      id: p.id,
      type: "evidence",
      column: 2,
      title: p.label,
      kicker: p.kind === "impact" ? "брызги" : "капли",
      glyph: "pattern",
      status: "fact",
      statusLabel: STATUS_LABEL.fact,
      text: p.sourceId ? label(p.sourceId) : undefined,
      absorbs: absorbedBy(p.id),
    });
  }
  for (const s of c.samples) {
    evidence.push({ id: s.id, type: "evidence", column: 2, title: s.label, kicker: "проба", glyph: "sample", status: "fact", statusLabel: STATUS_LABEL.fact });
  }
  for (const r of c.labResults) {
    const title = r.sourceId ? label(r.sourceId) : `${LAB_METHOD[r.method] ?? r.method}: ${r.sampleId}`;
    evidence.push({
      id: r.id,
      type: "evidence",
      column: 2,
      title,
      kicker: "лаборатория",
      glyph: "lab",
      status: r.reviewed ? "fact" : "unknown",
      statusLabel: r.reviewed ? STATUS_LABEL.fact : "не проверено",
      absorbs: absorbedBy(r.id),
    });
  }
  for (const s of c.sources.filter((x) => !alias.has(x.id))) {
    evidence.push({
      id: s.id,
      type: "evidence",
      column: 2,
      title: s.label,
      kicker: SOURCE_KICKER[s.type] ?? s.type,
      glyph: (s.type in SOURCE_KICKER ? s.type : "other") as Glyph,
      status: "fact",
      statusLabel: STATUS_LABEL.fact,
      text: s.caveat ?? undefined,
    });
  }
  evidence.forEach((card, i) => cards.push({ ...card, column: 2 + Math.floor(i / EVIDENCE_PER_COLUMN) }));

  // Результаты экспертов: распечатки с числами. ID с «res__»: сервер хранит раскладку только для [A-Za-z0-9_-].
  // Считает сервер (эксперты задания 02–03), доска только показывает.
  for (const p of c.patterns) {
    cards.push({
      id: `res__${p.id}`,
      type: "result",
      column: 5,
      title: p.kind === "impact" ? "Область происхождения брызг" : "Направление дорожки капель",
      kicker: "расчёт брызг",
      status: "computed",
      statusLabel: STATUS_LABEL.computed,
      expert: { kind: p.kind === "impact" ? "bpa" : "drip", targetId: p.id },
    });
  }
  for (const s of c.samples) {
    cards.push({
      id: `res__${s.id}`,
      type: "result",
      column: 5,
      title: `Химия: ${s.label}`,
      kicker: "расчёт химика",
      status: "computed",
      statusLabel: STATUS_LABEL.computed,
      expert: { kind: "chem", targetId: s.id },
    });
  }

  for (const h of state.hypotheses) {
    cards.push({
      id: h.id,
      type: "hypothesis",
      column: 6,
      title: h.title,
      kicker: `версия ${h.id}`,
      status: h.origin === "ai" ? "ai" : "unknown",
      statusLabel: h.origin === "ai" ? STATUS_LABEL.ai : "не доказано",
    });
  }
  return cards;
}

/** Все нити: из дела, поверх — состояние (в нём автонити и решения эксперта; по id побеждает состояние). */
export function mergeThreads(c: Case, state: CaseState): Thread[] {
  const byId = new Map<string, Thread>();
  c.board.threads.forEach((t) => byId.set(t.id, t));
  state.threads.forEach((t) => byId.set(t.id, t));
  return [...byId.values()];
}

export interface ThreadFilter {
  hideProposed: boolean;
  hideRejected: boolean;
}

/** Нити доски: концы переведены на видимые карточки, петли и нити к несуществующим карточкам отброшены. */
export function boardThreads(c: Case, state: CaseState, cards: BoardCard[], filter: ThreadFilter): BoardThread[] {
  const ids = new Set(cards.map((x) => x.id));
  const alias = absorbedSources(c);
  const caseIds = new Set(c.board.threads.map((t) => t.id));
  const ownIds = new Set(state.threads.filter((t) => t.origin === "human" && !caseIds.has(t.id)).map((t) => t.id));
  const out: BoardThread[] = [];
  for (const t of mergeThreads(c, state)) {
    if (filter.hideRejected && t.status === "rejected") continue;
    if (filter.hideProposed && t.status === "proposed") continue;
    const a = alias.get(t.from) ?? t.from;
    const b = alias.get(t.to) ?? t.to;
    if (a === b || !ids.has(a) || !ids.has(b)) continue;
    out.push({ ...t, a, b, own: ownIds.has(t.id) });
  }
  for (const card of cards) {
    if (!card.expert) continue;
    out.push({
      id: `local:${card.id}`,
      from: card.id,
      to: card.expert.targetId,
      a: card.id,
      b: card.expert.targetId,
      kind: "derived_from",
      origin: "algorithm",
      status: "confirmed",
      note: "расчёт сделан по этим пятнам или этой пробе",
      confirmedBy: null,
      confirmedAt: null,
      local: true,
    });
  }
  return out;
}

/** Карточки в пределах depth шагов по нитям от выбранной (сама выбранная тоже). */
export function neighbors(threads: Pick<BoardThread, "a" | "b">[], id: string, depth: number): Set<string> {
  const seen = new Set([id]);
  let frontier = [id];
  for (let step = 0; step < depth; step++) {
    const next: string[] = [];
    for (const t of threads) {
      for (const [x, y] of [[t.a, t.b], [t.b, t.a]] as const) {
        if (frontier.includes(x) && !seen.has(y)) {
          seen.add(y);
          next.push(y);
        }
      }
    }
    frontier = next;
  }
  return seen;
}

export const CARD_SIZE: Record<CardType, { w: number; h: number }> = {
  person: { w: 184, h: 124 },
  statement: { w: 248, h: 244 },
  evidence: { w: 168, h: 200 },
  result: { w: 232, h: 226 },
  hypothesis: { w: 184, h: 150 },
};

const GAP_X = 52;
const GAP_Y = 30;
const MARGIN = 40;

/**
 * Порядок в колонке: карточки, связанные нитью, встают рядом (нить не перечёркивает соседей).
 * Жадно: после каждой карточки сразу идут её ещё не поставленные соседи из той же колонки.
 */
export function orderColumn(list: BoardCard[], links: Pick<BoardThread, "a" | "b">[]): BoardCard[] {
  const ids = new Set(list.map((x) => x.id));
  const byId = new Map(list.map((x) => [x.id, x]));
  const placed = new Set<string>();
  const out: BoardCard[] = [];
  const place = (card: BoardCard) => {
    if (placed.has(card.id)) return;
    placed.add(card.id);
    out.push(card);
    for (const t of links) {
      const other = t.a === card.id ? t.b : t.b === card.id ? t.a : null;
      if (other && ids.has(other) && !placed.has(other)) place(byId.get(other)!);
    }
  };
  list.forEach(place);
  return out;
}

/**
 * Своё дело, пока в нём только метки улик и материалы (задание 22): людей, показаний, результатов и версий нет.
 * Тогда метки встают колонкой слева, а материалы — справа от них, и нить «улика видна на материале» идёт поперёк,
 * а не петлёй внутри одной колонки. У показательных дел раскладка прежняя.
 */
export function marksBesideMaterials(cards: BoardCard[]): boolean {
  return cards.every((x) => x.type === "evidence") && cards.some((x) => x.glyph === "item") && cards.some((x) => x.glyph !== "item");
}

/** Начальная раскладка колонками. Ширина колонки — по самой широкой карточке в ней. */
export function layout(cards: BoardCard[], links: Pick<BoardThread, "a" | "b">[] = []): Record<string, { x: number; y: number }> {
  const columns = new Map<number, BoardCard[]>();
  // Улики (три подколонки) упорядочиваем вместе, потом снова режем на подколонки.
  const evidence = orderColumn(cards.filter((x) => x.type === "evidence"), links);
  const cut = (list: BoardCard[], from: number) => list.map((x, i) => ({ ...x, column: from + Math.floor(i / EVIDENCE_PER_COLUMN) }));
  let placed = cut(evidence, 2);
  if (marksBesideMaterials(cards)) {
    // материалы — в порядке меток: связанные с первой меткой выше (orderColumn уже поставил их следом за ней)
    const marks = evidence.filter((x) => x.glyph === "item");
    placed = [...cut(marks, 2), ...cut(evidence.filter((x) => x.glyph !== "item"), 2 + Math.ceil(marks.length / EVIDENCE_PER_COLUMN))];
  }
  const reordered = [...cards.filter((x) => x.type !== "evidence"), ...placed];
  reordered.forEach((card) => columns.set(card.column, [...(columns.get(card.column) ?? []), card]));
  columns.forEach((list, col) => columns.set(col, list[0].type === "evidence" ? list : orderColumn(list, links)));
  const out: Record<string, { x: number; y: number }> = {};
  let x = MARGIN;
  for (const col of [...columns.keys()].sort((p, q) => p - q)) {
    const list = columns.get(col)!;
    let y = MARGIN + 28; // место под заголовок колонки
    let width = 0;
    for (const card of list) {
      const size = CARD_SIZE[card.type];
      out[card.id] = { x, y };
      y += size.h + GAP_Y;
      width = Math.max(width, size.w);
    }
    x += width + GAP_X;
  }
  return out;
}

/**
 * Нить между двумя булавками: квадратичная кривая Безье, точка контроля ниже середины — провисание.
 * Чем длиннее нить, тем сильнее провисает (но не больше 150 px). Почти вертикальная нить (карточки в одной
 * колонке) отводится вправо, чтобы не идти по середине карточек между булавками.
 * Возвращает путь и точку середины кривой.
 */
export function threadPath(sx: number, sy: number, tx: number, ty: number) {
  const dist = Math.hypot(tx - sx, ty - sy);
  const sag = Math.min(150, 16 + dist * 0.16);
  const steep = dist > 0 ? ((ty - sy) / dist) ** 2 : 0;
  const aside = steep > 0.5 ? steep * Math.min(260, 120 + dist * 0.25) : 0;
  const cx = (sx + tx) / 2 + aside;
  const cy = (sy + ty) / 2 + sag * (1 - steep);
  const midX = (sx + 2 * cx + tx) / 4;
  const midY = (sy + 2 * cy + ty) / 4;
  return { d: `M ${r(sx)} ${r(sy)} Q ${r(cx)} ${r(cy)} ${r(tx)} ${r(ty)}`, midX, midY, sag, aside };
}

const r = (v: number) => Math.round(v * 10) / 10;

/** Детерминированный наклон карточки, −2,4…2,4°: доска выглядит «живой», но не прыгает между перезагрузками. */
export function tilt(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return (((h >>> 0) % 49) - 24) / 10;
}

/** Фрагменты показания, которые материалы опровергают: [начало, конец) в тексте, без пересечений. */
export function markRanges(text: string, quotes: string[]): [number, number][] {
  const ranges: [number, number][] = [];
  for (const q of quotes) {
    const at = q ? text.indexOf(q) : -1;
    if (at >= 0) ranges.push([at, at + q.length]);
  }
  ranges.sort((p, q) => p[0] - q[0]);
  const merged: [number, number][] = [];
  for (const rg of ranges) {
    const last = merged[merged.length - 1];
    if (last && rg[0] <= last[1]) last[1] = Math.max(last[1], rg[1]);
    else merged.push([...rg]);
  }
  return merged;
}
