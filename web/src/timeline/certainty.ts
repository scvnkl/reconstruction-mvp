// Насколько восстановлен каждый момент вечера. Считает код по наблюдениям дела, без модели и без вымысла.
//
//   установлено   — в пределах ±ANCHOR_S от наблюдения из надёжного проверенного материала;
//   неопределённо — между двумя наблюдениями одного человека (где он был на концах, известно; между ними — нет),
//                   а также около наблюдений из ненадёжного или непроверенного материала;
//   неизвестно    — никакие материалы этот момент не покрывают.
//
// Отрезки не пересекаются и покрывают всё дело [0, durationS]: у каждого момента ровно один статус.
import type { Case } from "../types/generated";

export type Certainty = "known" | "partial" | "unknown";

export const CERTAINTY_LABEL: Record<Certainty, string> = {
  known: "установлено",
  partial: "неопределённо",
  unknown: "неизвестно",
};

/** Наблюдение «держит» момент в пределах полутора минут: точнее часы СКУД и камер не сверены. */
export const ANCHOR_S = 90;
/** Материал надёжный, если его вес не ниже этого (показания — 0,3, справочник — 0,5). */
export const RELIABLE = 0.8;

export interface Anchor {
  id: string;
  t: number;
  objectId: string;
  /** Что видно на шкале и в строке состояния: «Белов А. Д.: проходная (вход)». */
  label: string;
  sourceId: string;
  reliable: boolean;
}

export interface Segment {
  from: number;
  to: number;
  status: Certainty;
  /** Почему такой статус: наблюдения или люди, которые его дают. */
  why: string;
}

const short = (label: string) => label.split(",")[0].trim();

export function anchors(c: Case): Anchor[] {
  const source = new Map(c.sources.map((s) => [s.id, s]));
  const object = new Map(c.objects.map((o) => [o.id, o]));
  const place = new Map(c.places.map((p) => [p.id, p]));
  return c.observations
    .filter((o): o is typeof o & { t: number } => o.t !== null)
    .map((o) => {
      const s = o.sourceId ? source.get(o.sourceId) : undefined;
      const who = short(object.get(o.objectId)?.label ?? o.objectId);
      const where = o.placeId ? (place.get(o.placeId)?.label ?? o.placeId) : "место не указано";
      const dir = o.direction === "in" ? " (вход)" : o.direction === "out" ? " (выход)" : "";
      return {
        id: o.id,
        t: o.t,
        objectId: o.objectId,
        label: `${who}: ${where}${dir}`,
        sourceId: o.sourceId,
        reliable: o.reviewed && (s?.reliabilityWeight ?? 0) >= RELIABLE,
      };
    })
    .sort((a, b) => a.t - b.t || a.id.localeCompare(b.id));
}

/** Конец шкалы: длительность из дела или последнее наблюдение плюс десять минут (как в сцене). */
export function caseEnd(c: Case): number {
  return c.durationS ?? Math.max(3600, ...c.observations.map((o) => (o.t ?? 0) + 600));
}

const RANK: Record<Certainty, number> = { unknown: 0, partial: 1, known: 2 };

export function segments(c: Case): Segment[] {
  const end = caseEnd(c);
  const list = anchors(c);
  const object = new Map(c.objects.map((o) => [o.id, o]));
  // Интервалы с причинами; потом на каждом элементарном отрезке берём самый сильный статус.
  const spans: { from: number; to: number; status: Certainty; why: string }[] = [];
  for (const a of list) {
    spans.push({ from: a.t - ANCHOR_S, to: a.t + ANCHOR_S, status: a.reliable ? "known" : "partial", why: a.label });
  }
  const byObject = new Map<string, Anchor[]>();
  list.forEach((a) => byObject.set(a.objectId, [...(byObject.get(a.objectId) ?? []), a]));
  byObject.forEach((own, objectId) => {
    for (let i = 1; i < own.length; i++) {
      spans.push({ from: own[i - 1].t, to: own[i].t, status: "partial", why: `${short(object.get(objectId)?.label ?? objectId)}: между наблюдениями` });
    }
  });
  const cuts = new Set<number>([0, end]);
  spans.forEach((s) => {
    cuts.add(clamp(s.from, 0, end));
    cuts.add(clamp(s.to, 0, end));
  });
  const points = [...cuts].sort((a, b) => a - b);
  const out: Segment[] = [];
  for (let i = 1; i < points.length; i++) {
    const from = points[i - 1];
    const to = points[i];
    if (to <= from) continue;
    const mid = (from + to) / 2;
    const covering = spans.filter((s) => s.from <= mid && mid <= s.to);
    const best = covering.reduce<Certainty>((acc, s) => (RANK[s.status] > RANK[acc] ? s.status : acc), "unknown");
    const why = [...new Set(covering.filter((s) => s.status === best).map((s) => s.why))].join("; ");
    const last = out[out.length - 1];
    if (last && last.status === best && last.why === why) last.to = to;
    else out.push({ from, to, status: best, why: best === "unknown" ? "материалов на этот промежуток нет" : why });
  }
  return out;
}

export function statusAt(segs: Segment[], t: number): Segment {
  return segs.find((s) => s.from <= t && t < s.to) ?? segs[segs.length - 1];
}

/** Следующий (dir = 1) или предыдущий (dir = −1) момент наблюдения; null, если дальше их нет. */
export function stepAnchor(list: Anchor[], t: number, dir: 1 | -1): Anchor | null {
  if (dir > 0) return list.find((a) => a.t > t + 0.5) ?? null;
  return [...list].reverse().find((a) => a.t < t - 0.5) ?? null;
}

/** Доля каждого статуса во времени дела: для подписи «восстановлено 6 % вечера». */
export function shares(segs: Segment[]): Record<Certainty, number> {
  const total = segs.reduce((acc, s) => acc + (s.to - s.from), 0) || 1;
  const out: Record<Certainty, number> = { known: 0, partial: 0, unknown: 0 };
  segs.forEach((s) => (out[s.status] += (s.to - s.from) / total));
  return out;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
