// Треки шкалы времени: у каждого человека и предмета — точки наблюдений и пропуски между ними.
// Между точками ничего не дорисовывается: пропуск — это пропуск. Версия — отдельная полоса и только по выбору.
import type { Case, Hypothesis } from "../types/generated";
import { caseEnd } from "./certainty.ts";

export interface TrackPoint {
  id: string;
  t: number;
  placeId: string;
  sourceId: string;
  sourceType: string;
  reviewed: boolean;
  direction: "in" | "out" | null;
}

export interface Span {
  from: number;
  to: number;
}

export interface VersionSpan extends Span {
  predictionId: string;
  placeId: string;
  /** «хотя бы раз», «всё время» или «в момент». */
  how: "at" | "throughout" | "sometime";
}

export interface Track {
  objectId: string;
  label: string;
  kind: "person" | "item";
  points: TrackPoint[];
  /** Интервалы без наблюдений, включая начало и конец вечера. */
  gaps: Span[];
  version: VersionSpan[];
}

export function tracks(c: Case, h: Hypothesis | null): Track[] {
  const end = caseEnd(c);
  const sourceType = new Map(c.sources.map((s) => [s.id, s.type]));
  const predicted = new Map<string, VersionSpan[]>();
  for (const p of h?.predictions ?? []) {
    const cl = p.claim;
    if (!p.expect || (cl.kind !== "at" && cl.kind !== "throughout" && cl.kind !== "sometime")) continue;
    const span: VersionSpan =
      cl.kind === "at"
        ? { from: cl.t, to: cl.t, predictionId: p.id, placeId: cl.placeId, how: "at" }
        : { from: cl.from, to: cl.to, predictionId: p.id, placeId: cl.placeId, how: cl.kind };
    predicted.set(cl.objectId, [...(predicted.get(cl.objectId) ?? []), span]);
  }
  const out: Track[] = [];
  for (const o of c.objects) {
    const points = c.observations
      .filter((x) => x.objectId === o.id && x.t !== null)
      .map((x) => ({
        id: x.id,
        t: x.t as number,
        placeId: x.placeId,
        sourceId: x.sourceId,
        sourceType: sourceType.get(x.sourceId) ?? "other",
        reviewed: x.reviewed,
        direction: x.direction,
      }))
      .sort((a, b) => a.t - b.t);
    const version = predicted.get(o.id) ?? [];
    // Люди — всегда (их отсутствие на шкале тоже сведение); предметы — если о них есть что показать.
    if (o.kind === "item" && !points.length && !version.length) continue;
    const gaps: Span[] = [];
    let prev = 0;
    for (const p of points) {
      if (p.t > prev) gaps.push({ from: prev, to: p.t });
      prev = Math.max(prev, p.t);
    }
    if (prev < end) gaps.push({ from: prev, to: end });
    out.push({ objectId: o.id, label: o.label.split(",")[0].trim(), kind: o.kind, points, gaps, version });
  }
  return out;
}
