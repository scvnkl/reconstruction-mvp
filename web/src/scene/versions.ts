// Призрак выбранной версии: где версия помещает людей и события. Это предположение, а не наблюдение:
// всё, что строится здесь, подписывается словом «Версия».

import type { Case, Hypothesis } from "../types/generated";
import { placeCenter } from "./caseGeometry.ts";
import type { Vec3 } from "./units.ts";

export interface Waypoint {
  positionMm: Vec3;
  note: string;
  from?: number;
  to?: number;
  /** Высота головы по версии, мм (из blood_origin). */
  heightMm?: [number, number];
}

const same = (a: Vec3, b: Vec3) => Math.abs(a[0] - b[0]) < 1 && Math.abs(a[2] - b[2]) < 1;

/** Точки пути версии в комнате: вход через проём → моменты со временем → место удара → движение капель. */
export function versionWaypoints(c: Case, h: Hypothesis): Waypoint[] {
  const entries: Waypoint[] = [];
  const timed: Waypoint[] = [];
  const events: Waypoint[] = [];
  for (const p of h.predictions) {
    if (!p.expect) continue; // версия утверждает, что этого не было: пути не даёт
    const cl = p.claim;
    if (cl.kind === "clearance") {
      const op = c.openings.find((o) => o.id === cl.openingId);
      if (op?.anchorMm) entries.push({ positionMm: [op.anchorMm[0], 0, op.anchorMm[2]], note: `через ${op.label}` });
    } else if (cl.kind === "at" || cl.kind === "throughout" || cl.kind === "sometime") {
      const pos = placeCenter(c, cl.placeId);
      if (!pos) continue;
      const [from, to] = cl.kind === "at" ? [cl.t, cl.t] : [cl.from, cl.to];
      timed.push({ positionMm: pos, note: c.places.find((x) => x.id === cl.placeId)?.label ?? cl.placeId, from, to });
    } else if (cl.kind === "blood_origin" && cl.placeId) {
      const pos = placeCenter(c, cl.placeId);
      if (pos) events.push({ positionMm: pos, note: "удар", heightMm: cl.heightMm as [number, number] });
    } else if (cl.kind === "drip_direction") {
      const a = placeCenter(c, cl.fromPlaceId);
      const b = placeCenter(c, cl.toPlaceId);
      if (a) events.push({ positionMm: a, note: "капли: начало" });
      if (b) events.push({ positionMm: b, note: "капли: конец" });
    }
  }
  timed.sort((a, b) => (a.from ?? 0) - (b.from ?? 0));
  const out: Waypoint[] = [];
  for (const w of [...entries, ...timed, ...events]) {
    const last = out[out.length - 1];
    if (last && same(last.positionMm, w.positionMm)) {
      out[out.length - 1] = { ...last, ...w, note: `${last.note}; ${w.note}`, heightMm: w.heightMm ?? last.heightMm };
    } else {
      out.push(w);
    }
  }
  return out;
}

/** Где стоит призрак в момент t. Без времени в версии — в месте удара (или в первой точке пути). */
export function ghostPosition(path: Waypoint[], t: number | null): Waypoint | null {
  if (!path.length) return null;
  const timed = path.filter((w) => w.from !== undefined);
  if (t !== null && timed.length) {
    const inside = timed.find((w) => (w.from as number) <= t && t <= (w.to as number));
    if (inside) return inside;
    for (let i = 0; i + 1 < timed.length; i++) {
      const a = timed[i];
      const b = timed[i + 1];
      if ((a.to as number) < t && t < (b.from as number)) {
        // движение между точками самой версии — версия так утверждает, это не наблюдение
        const k = (t - (a.to as number)) / ((b.from as number) - (a.to as number));
        const p = a.positionMm.map((v, j) => v + (b.positionMm[j] - v) * k) as Vec3;
        return { positionMm: p, note: `между: ${a.note} → ${b.note}` };
      }
    }
  }
  return path.find((w) => w.heightMm) ?? path[0];
}
