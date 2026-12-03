// Где что находится в комнате, в миллиметрах дела. Только данные дела: смена case.json меняет сцену без правки кода.

import type { Case, Observation, Thread } from "../types/generated";
import { type Vec3, mid } from "./units.ts";

export type MarkerKind = "pattern" | "item" | "sample";

export interface EvidenceMarker {
  id: string;
  number: number;
  kind: MarkerKind;
  label: string;
  positionMm: Vec3;
}

/** Прямоугольник зоны на полу: свой или ближайшего предка. coarse — взят у предка. */
export function placeRect(c: Case, placeId: string): { rect: number[]; coarse: boolean } | null {
  const byId = new Map(c.places.map((p) => [p.id, p]));
  let cur = byId.get(placeId);
  const seen = new Set<string>();
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    if (cur.rectMm) return { rect: cur.rectMm, coarse: cur.id !== placeId };
    cur = cur.parentId ? byId.get(cur.parentId) : undefined;
  }
  return null;
}

/** Точка зоны на полу (центр прямоугольника или pointMm). null — зона вне сцены (проходная, коридор). */
export function placeCenter(c: Case, placeId: string): Vec3 | null {
  const place = c.places.find((p) => p.id === placeId);
  if (place?.pointMm) return [...place.pointMm] as Vec3;
  const r = placeRect(c, placeId);
  if (!r || r.coarse) return null;
  const [x0, z0, x1, z1] = r.rect;
  return [(x0 + x1) / 2, 0, (z0 + z1) / 2];
}

export function patternCenter(c: Case, patternId: string): Vec3 | null {
  const st = c.stains.filter((s) => s.patternId === patternId);
  if (!st.length) return null;
  const sum = st.reduce((a, s) => [a[0] + s.positionMm[0], a[1] + s.positionMm[1], a[2] + s.positionMm[2]], [0, 0, 0]);
  return [sum[0] / st.length, sum[1] / st.length, sum[2] / st.length];
}

/** Позиция любой записи дела, если её можно показать в комнате. */
export function positionOf(c: Case, id: string): Vec3 | null {
  const obj = c.objects.find((o) => o.id === id);
  if (obj) return obj.pointMm ? ([...obj.pointMm] as Vec3) : null;
  if (c.places.some((p) => p.id === id)) return placeCenter(c, id);
  if (c.patterns.some((p) => p.id === id)) return patternCenter(c, id);
  const stain = c.stains.find((s) => s.id === id);
  if (stain) return [...stain.positionMm] as Vec3;
  const sample = c.samples.find((s) => s.id === id);
  if (sample) {
    const at = sample.objectId ? positionOf(c, sample.objectId) : null;
    return at ?? (sample.placeId ? placeCenter(c, sample.placeId) : null);
  }
  const lab = c.labResults.find((r) => r.id === id);
  if (lab) return positionOf(c, lab.sampleId);
  const furniture = c.furniture.find((f) => f.id === id);
  if (furniture) return mid(furniture.minMm, furniture.maxMm);
  const opening = c.openings.find((o) => o.id === id);
  if (opening?.anchorMm) return [...opening.anchorMm] as Vec3;
  return null;
}

/** Метки улик, как таблички с номерами на месте происшествия: узоры, предметы, образцы. */
export function evidenceMarkers(c: Case): EvidenceMarker[] {
  const out: EvidenceMarker[] = [];
  const push = (id: string, kind: MarkerKind, label: string) => {
    const p = positionOf(c, id);
    if (p) out.push({ id, kind, label, positionMm: p, number: out.length + 1 });
  };
  c.patterns.forEach((p) => push(p.id, "pattern", p.label));
  c.objects.filter((o) => o.kind === "item").forEach((o) => push(o.id, "item", o.label));
  c.samples.forEach((s) => push(s.id, "sample", s.label));
  return out;
}

export interface PlacedObservation {
  obs: Observation;
  label: string;
  placeLabel: string;
  positionMm: Vec3 | null;
}

/** Подтверждённые положения в окрестности t (±window с). Сцена берёт отсюда список «Вне сцены»; людей в комнате строит people.ts. */
export function observationsNear(c: Case, t: number | null, windowS = 120): PlacedObservation[] {
  if (t === null) return [];
  return c.observations
    .filter((o) => o.reviewed && o.t !== null && Math.abs((o.t as number) - t) <= windowS)
    .map((o) => ({
      obs: o,
      label: c.objects.find((x) => x.id === o.objectId)?.label ?? o.objectId,
      placeLabel: c.places.find((p) => p.id === o.placeId)?.label ?? o.placeId,
      positionMm: placeCenter(c, o.placeId),
    }));
}

/** Подтверждённые нити: board.threads из дела, поверх — состояние (по id побеждает состояние). */
export function confirmedThreads(c: Case, stateThreads: Thread[]): Thread[] {
  const byId = new Map<string, Thread>();
  c.board.threads.forEach((t) => byId.set(t.id, t));
  stateThreads.forEach((t) => byId.set(t.id, t));
  return [...byId.values()].filter((t) => t.status === "confirmed");
}

export function labelOf(c: Case, id: string): string {
  for (const section of [c.objects, c.places, c.patterns, c.samples, c.sources, c.statements, c.furniture, c.openings]) {
    const hit = (section as { id: string; label?: string }[]).find((x) => x.id === id);
    if (hit) return hit.label ?? id;
  }
  return id;
}
