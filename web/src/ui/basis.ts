// К чему на месте происшествия относится утверждение версии: какие объекты показать на плане, какие зоны
// и к какому моменту перейти в сцене. Только то, что есть в деле: нет точки — нет метки, нет времени — нет момента.
// Модуль без React: его проверяют node --test.
import { placeRect, positionOf } from "../scene/caseGeometry.ts";
import type { Case, Prediction } from "../types/generated";

export type Claim = Prediction["claim"];

export interface Targets {
  /** Объекты с точкой в помещении: метки улик, предметы, проём. */
  ids: string[];
  /** Зоны пола: положение известно до зоны, а не до точки. */
  zones: string[];
  /** Момент для сцены, если утверждение привязано ко времени; иначе null. */
  t: number | null;
  /** Утверждение говорит об отрезке времени: [с, по]. */
  span: [number, number] | null;
}

/** Зона, которую можно показать на плане: свой прямоугольник и не вся комната. */
export function isZone(c: Case, id: string): boolean {
  const p = c.places.find((x) => x.id === id);
  if (!p?.rectMm) return false;
  const r = placeRect(c, id);
  if (!r || r.coarse) return false;
  const [x0, z0, x1, z1] = r.rect;
  return (x1 - x0) * (z1 - z0) < 0.9 * c.roomMm.width * c.roomMm.depth;
}

/** Объекты и зоны записи дела, которые есть на плане. Человек без точки на плане не показывается. */
export function placeTargets(c: Case, ids: (string | null | undefined)[]): Pick<Targets, "ids" | "zones"> {
  const out = { ids: [] as string[], zones: [] as string[] };
  for (const id of ids) {
    if (!id) continue;
    if (c.places.some((p) => p.id === id)) {
      if (isZone(c, id) && !out.zones.includes(id)) out.zones.push(id);
      continue;
    }
    if (positionOf(c, id) && !out.ids.includes(id)) out.ids.push(id);
  }
  return out;
}

export function claimTargets(c: Case, cl: Claim): Targets {
  switch (cl.kind) {
    case "at":
      return { ...placeTargets(c, [cl.objectId, cl.placeId]), t: cl.t, span: null };
    case "throughout":
    case "sometime":
      return { ...placeTargets(c, [cl.objectId, cl.placeId]), t: cl.from, span: [cl.from, cl.to] };
    case "no_entry":
      return { ...placeTargets(c, []), t: cl.from, span: [cl.from, cl.to] };
    case "clearance":
      return { ...placeTargets(c, [cl.openingId]), t: null, span: null };
    case "blood_origin":
      return { ...placeTargets(c, [cl.patternId, cl.placeId]), t: null, span: null };
    case "drip_direction":
      return { ...placeTargets(c, [cl.patternId, cl.fromPlaceId, cl.toPlaceId]), t: null, span: null };
    case "substance_present":
    case "presumptive_test":
      return { ...placeTargets(c, [cl.sampleId]), t: null, span: null };
  }
}

/** Главный объект утверждения для выбора в сцене: первая точка, иначе первая зона, иначе null. */
export function mainTarget(t: Targets): string | null {
  return t.ids[0] ?? t.zones[0] ?? null;
}

/** Есть ли куда перейти: на план нужен объект или зона, в сцену — ещё и момент. */
export function canShowOnPlan(t: Targets): boolean {
  return t.ids.length + t.zones.length > 0;
}
export function canOpenInScene(t: Targets): boolean {
  return canShowOnPlan(t) || t.t !== null;
}

/**
 * Экспертиза, которая уже привязана к записи дела: узор брызг — расчёт крови, проба — химик.
 * Предмет — его пробы; фото узора — сам узор; лабораторный материал — проба, которую он описывает.
 */
export function expertTargets(c: Case, id: string): string[] {
  const out: string[] = [];
  const add = (x: string) => !out.includes(x) && out.push(x);
  if (c.patterns.some((p) => p.id === id) || c.samples.some((s) => s.id === id)) add(id);
  c.samples.filter((s) => s.objectId === id).forEach((s) => add(s.id));
  c.patterns.filter((p) => p.sourceId === id).forEach((p) => add(p.id));
  c.stains.filter((s) => s.sourceId === id && s.patternId).forEach((s) => add(s.patternId as string));
  c.labResults.filter((r) => r.sourceId === id || r.id === id).forEach((r) => add(r.sampleId));
  return out;
}
