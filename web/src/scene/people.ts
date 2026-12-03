// Люди в сцене в момент t: кто где стоит, сидит или лежит и как идёт между точками.
// У каждой фигуры свой вид знания, и сцена показывает его по-разному:
//   observed — подтверждённое наблюдение (±2 мин): сплошная фигура;
//   assumed  — переход между двумя наблюдениями одного человека: путь и время — предположение;
//   stated   — так сказано в показаниях (принятое уточнение): только со слов;
//   version  — так утверждает выбранная версия (призрак).
// Только данные дела и состояния: смена case.json меняет людей без правки кода.

import type { Case, Clarification, Hypothesis, Observation } from "../types/generated";
import { placeCenter } from "./caseGeometry.ts";
import { type NavGrid, along, findPath, heightAt, isFree, pathLength, snapFree } from "./navigation.ts";
import { clockAt, type Vec3 } from "./units.ts";
import { versionWaypoints, type Waypoint } from "./versions.ts";

export type Pose = "standing" | "sitting" | "lying";
export type FigureKind = "observed" | "assumed" | "stated" | "version";

export interface Figure {
  key: string;
  objectId: string | null;
  name: string;
  kind: FigureKind;
  pose: Pose;
  /** Точка опоры: ступни (стоит), сиденье (сидит), середина тела на полу (лежит). */
  positionMm: Vec3;
  /** Куда смотрит лицо (стоит, сидит, идёт) или голова (лежит): угол вокруг вертикали, atan2(dx, dz). */
  heading: number;
  walking: boolean;
  /** Пройденный путь, мм: по нему качаются ноги, походка не зависит от скорости перемотки. */
  strideMm: number;
  title: string;
  note: string;
  /** Сидит на полу (стула рядом нет): ноги вытянуты вперёд. */
  onFloor?: boolean;
  /** Путь, который стоит нарисовать пунктиром (переход или версия). */
  route?: Vec3[];
}

/** Окно вокруг наблюдения, в котором человек считается увиденным, с. */
export const OBS_WINDOW_S = 120;

const shortName = (label: string) => label.split(",")[0].trim();

const PEOPLE_COLORS = ["#c98b5a", "#6f9fb3", "#a7b36f", "#b37aa0", "#d0b25e", "#8a8fc4", "#c46f6f"];
/** Цвет одежды человека: по порядку в деле, у одного человека всегда один цвет. */
export function personColor(c: Case, objectId: string | null): string {
  const people = c.objects.filter((o) => o.kind === "person");
  const i = people.findIndex((o) => o.id === objectId);
  return i < 0 ? "#d4c6b0" : PEOPLE_COLORS[i % PEOPLE_COLORS.length];
}

function towardCenter(c: Case, p: Vec3): number {
  const dx = c.roomMm.width / 2 - p[0];
  const dz = c.roomMm.depth / 2 - p[2];
  return Math.hypot(dx, dz) < 1 ? 0 : Math.atan2(dx, dz);
}

const center = (f: { minMm: number[]; maxMm: number[] }): Vec3 => [
  (f.minMm[0] + f.maxMm[0]) / 2,
  (f.minMm[1] + f.maxMm[1]) / 2,
  (f.minMm[2] + f.maxMm[2]) / 2,
];

function nearestFurniture(c: Case, p: readonly number[], models: string[], maxMm: number) {
  let best: (typeof c.furniture)[number] | null = null;
  let bestD = maxMm;
  for (const f of c.furniture) {
    if (!f.model || !models.includes(f.model)) continue;
    const q = center(f);
    const d = Math.hypot(q[0] - p[0], q[2] - p[2]);
    if (d < bestD) [best, bestD] = [f, d];
  }
  return best;
}

/** Где и как разместить человека в позе у точки зоны: не внутри мебели, на стуле, на полу. */
export function place(c: Case, g: NavGrid, anchor: Vec3, pose: Pose): { positionMm: Vec3; heading: number; onFloor?: boolean } {
  if (pose === "sitting") {
    const chair = nearestFurniture(c, anchor, ["chair"], 1500);
    if (chair) {
      const p = center(chair);
      const desk = nearestFurniture(c, p, ["desk", "bench"], 2500);
      const seat = Math.min(480, chair.maxMm[1] * 0.5);
      const heading = desk ? Math.atan2(center(desk)[0] - p[0], center(desk)[2] - p[2]) : towardCenter(c, p);
      return { positionMm: [p[0], seat, p[2]], heading };
    }
    const p = snapFree(g, anchor, anchor[1]);
    return { positionMm: p, heading: towardCenter(c, p), onFloor: true };
  }
  if (pose === "lying") {
    // лежит на уровне пола точки зоны («у нижних ступеней» — на полу, «на пролёте» — на ступени):
    // голова в точке, тело — туда, где хватает места; при прочих равных голова у препятствия или ступени
    const head = snapFree(g, anchor, anchor[1]);
    let best = { heading: 0, score: -Infinity };
    for (let k = 0; k < 32; k++) {
      const a = (k / 32) * Math.PI * 2;
      const dx = Math.sin(a);
      const dz = Math.cos(a);
      let free = 0;
      for (let s = 0; s <= 1700; s += 100) {
        const x = head[0] - dx * s;
        const z = head[2] - dz * s;
        // допуск — одна ступень: на пролёте тело ложится вдоль ступени, а не в воздух
        if (isFree(g, x, z) && Math.abs(heightAt(g, x, z) - head[1]) < 160) free++;
      }
      // таз должен оказаться в комнате и не в мебели
      if (!isFree(g, head[0] - dx * 850, head[2] - dz * 850)) continue;
      const hx = head[0] + dx * 350;
      const hz = head[2] + dz * 350;
      const wall = !isFree(g, hx, hz) || heightAt(g, hx, hz) > head[1] + 30 ? 1 : 0;
      const score = free * 10 + wall * 5;
      if (score > best.score) best = { heading: a, score };
    }
    const dx = Math.sin(best.heading);
    const dz = Math.cos(best.heading);
    // опора лежащей фигуры — таз, в 850 мм от головы
    return { positionMm: [head[0] - dx * 850, head[1], head[2] - dz * 850], heading: best.heading };
  }
  const p = snapFree(g, anchor, anchor[1]);
  // стоит лицом к ближайшему предмету обстановки в зоне, иначе — к середине комнаты
  const thing = nearestFurniture(c, p, ["desk", "bench", "sink", "shelf", "fume_hood", "cabinet", "device"], 1100);
  const q = thing ? center(thing) : null;
  return { positionMm: p, heading: q ? Math.atan2(q[0] - p[0], q[2] - p[2]) : towardCenter(c, p) };
}

const posePhrase: Record<Pose, string> = { standing: "", sitting: ", сидит", lying: ", лежит" };

function placeLabel(c: Case, placeId: string): string {
  return c.places.find((p) => p.id === placeId)?.label ?? placeId;
}

/** Зона на всю комнату («лаборатория 305», «лестничная клетка»): точного места она не даёт. */
function wholeRoom(c: Case, placeId: string): boolean {
  const r = c.places.find((p) => p.id === placeId)?.rectMm;
  return !!r && (r[2] - r[0]) * (r[3] - r[1]) >= 0.9 * c.roomMm.width * c.roomMm.depth;
}

interface Timed {
  obs: Observation;
  anchor: Vec3 | null;
}

/** Все люди в момент t. clarifications — принятые уточнения показаний (состояние дела). */
export function figuresAt(c: Case, g: NavGrid, t: number | null, clarifications: Clarification[] = []): Figure[] {
  if (t === null) return [];
  const out: Figure[] = [];
  const clock = (s: number) => clockAt(c.startClock, s);
  for (const person of c.objects.filter((o) => o.kind === "person")) {
    const name = shortName(person.label);
    const timed: Timed[] = c.observations
      .filter((o) => o.objectId === person.id && o.reviewed && o.t !== null)
      .sort((a, b) => (a.t as number) - (b.t as number))
      .map((obs) => ({ obs, anchor: placeCenter(c, obs.placeId) }));

    // 1. Наблюдение рядом с t
    const near = timed
      .filter((x) => Math.abs((x.obs.t as number) - t) <= OBS_WINDOW_S)
      .sort((a, b) => Math.abs((a.obs.t as number) - t) - Math.abs((b.obs.t as number) - t))[0];
    if (near) {
      if (near.anchor) {
        const pose = (near.obs.pose ?? "standing") as Pose;
        out.push({
          key: `obs-${near.obs.id}`,
          objectId: person.id,
          name,
          kind: "observed",
          pose,
          ...place(c, g, near.anchor, pose),
          walking: false,
          strideMm: 0,
          title: `${name}, ${clock(near.obs.t as number)}`,
          note: `${placeLabel(c, near.obs.placeId)}${posePhrase[pose]}`,
        });
      }
      continue; // вне сцены (проходная, улица) — человек в списке «Вне сцены», не в комнате
    }

    // 2. Между двумя наблюдениями в сцене — предполагаемый переход
    const i = timed.findIndex((x, k) => k + 1 < timed.length && (x.obs.t as number) < t && t < (timed[k + 1].obs.t as number));
    if (i >= 0) {
      const a = timed[i];
      const b = timed[i + 1];
      if (a.anchor && b.anchor) {
        const ta = (a.obs.t as number) + OBS_WINDOW_S;
        const tb = (b.obs.t as number) - OBS_WINDOW_S;
        const pa = place(c, g, a.anchor, "standing").positionMm;
        const pb = place(c, g, b.anchor, "standing").positionMm;
        const route = a.obs.placeId === b.obs.placeId ? null : findPath(g, pa, pb);
        const note = `между наблюдениями ${clock(a.obs.t as number)} и ${clock(b.obs.t as number)}`;
        if (route && pathLength(route) > 1 && tb > ta) {
          const at = along(g, route, (t - ta) / (tb - ta));
          out.push({
            key: `between-${a.obs.id}`,
            objectId: person.id,
            name,
            kind: "assumed",
            pose: "standing",
            positionMm: at.positionMm,
            heading: at.heading,
            walking: true,
            strideMm: at.distMm,
            title: name,
            note: `переход ${clock(a.obs.t as number)} → ${clock(b.obs.t as number)}: путь и время неизвестны`,
            route,
          });
        } else {
          out.push({
            key: `between-${a.obs.id}`,
            objectId: person.id,
            name,
            kind: "assumed",
            pose: "standing",
            ...place(c, g, a.anchor, "standing"),
            walking: false,
            strideMm: 0,
            title: name,
            note,
          });
        }
        continue;
      }
    }
  }

  // 3. Со слов: принятые уточнения показаний о людях в зонах сцены
  for (const cl of clarifications) {
    const claim = cl.claim;
    if (claim.kind !== "at" && claim.kind !== "throughout" && claim.kind !== "sometime") continue;
    const [from, to] = claim.kind === "at" ? [claim.t - OBS_WINDOW_S, claim.t + OBS_WINDOW_S] : [claim.from, claim.to];
    if (t < from || t > to) continue;
    const anchor = placeCenter(c, claim.placeId);
    if (!anchor) continue;
    const person = c.objects.find((o) => o.id === claim.objectId);
    if (!person || person.kind !== "person") continue;
    // «был в комнате» без уточнения места: если человек уже в сцене, вторая фигура в середине комнаты только путает
    const whole = wholeRoom(c, claim.placeId);
    if (whole && out.some((f) => f.objectId === person.id)) continue;
    // поза — из наблюдения того же человека в той же зоне в пределах получаса, иначе стоит
    const obsPose = c.observations.find(
      (o) => o.objectId === person.id && o.placeId === claim.placeId && o.t !== null && Math.abs(o.t - t) < 1800 && o.pose,
    )?.pose as Pose | undefined;
    const pose: Pose = obsPose ?? "standing";
    const placed = place(c, g, anchor, pose);
    // уже видим этого человека в этом месте — второй фигуры не нужно
    const dup = out.some(
      (f) => f.objectId === person.id && f.kind === "observed" && Math.hypot(f.positionMm[0] - placed.positionMm[0], f.positionMm[2] - placed.positionMm[2]) < 600,
    );
    if (dup) continue;
    const st = cl.statementId ? c.statements.find((s) => s.id === cl.statementId) : null;
    const speaker = st ? shortName(c.objects.find((o) => o.id === st.speakerId)?.label ?? st.speakerId) : null;
    const when = claim.kind === "at" ? clock(claim.t) : `${claim.kind === "sometime" ? "в какой-то момент " : ""}${clock(from)}–${clock(to)}`;
    out.push({
      key: `stated-${cl.id}`,
      objectId: person.id,
      name: shortName(person.label),
      kind: "stated",
      pose,
      ...placed,
      walking: false,
      strideMm: 0,
      title: shortName(person.label),
      note: `${speaker ?? "уточнение без показаний"}: ${placeLabel(c, claim.placeId)}${whole ? " (где именно — не сказано)" : ""}, ${when}`,
    });
  }

  // Несколько человек в одной точке не стоят друг в друге: раздвигаем по кругу и снова ищем свободное место
  for (let i = 1; i < out.length; i++) {
    const clash = out.slice(0, i).filter((f) => Math.hypot(f.positionMm[0] - out[i].positionMm[0], f.positionMm[2] - out[i].positionMm[2]) < 450).length;
    if (!clash || out[i].pose === "sitting") continue;
    const a = (clash * Math.PI * 2) / 5;
    const p = out[i].positionMm;
    out[i] = { ...out[i], positionMm: snapFree(g, [p[0] + Math.sin(a) * 550, p[1], p[2] + Math.cos(a) * 550], p[1]) };
  }
  return out;
}

/** Поза призрака версии по высоте головы из брызг над полом в этом месте: у пола — лежит, на высоте сидящего — сидит. */
export function poseFromHead(heightMm?: [number, number], floorMm = 0): Pose {
  if (!heightMm) return "standing";
  const head = (heightMm[0] + heightMm[1]) / 2 - floorMm;
  return head < 600 ? "lying" : head < 1450 ? "sitting" : "standing";
}

function routeOf(g: NavGrid, ws: Waypoint[]): Vec3[] {
  const pts: Vec3[] = [];
  for (let i = 0; i < ws.length; i++) {
    if (i === 0) {
      pts.push(snapFree(g, ws[0].positionMm, ws[0].positionMm[1]));
      continue;
    }
    const p = findPath(g, ws[i - 1].positionMm, ws[i].positionMm);
    if (p) pts.push(...p.slice(1));
    else pts.push(snapFree(g, ws[i].positionMm, ws[i].positionMm[1]));
  }
  return pts;
}

/** Призрак выбранной версии в момент t: где версия помещает человека, его поза и путь пунктиром. */
export function versionFigure(c: Case, g: NavGrid, h: Hypothesis, t: number | null): Figure | null {
  const ws = versionWaypoints(c, h);
  if (!ws.length) return null;
  const route = routeOf(g, ws);
  const base = { key: `version-${h.id}`, objectId: null, name: `Версия ${h.id}`, kind: "version" as const, title: `Версия ${h.id}: ${h.title}`, route };
  const timed = ws.filter((w) => w.from !== undefined);
  if (t !== null && timed.length) {
    const inside = timed.find((w) => (w.from as number) <= t && t <= (w.to as number));
    if (inside) {
      const pose = poseFromHead(inside.heightMm, heightAt(g, inside.positionMm[0], inside.positionMm[2]));
      return { ...base, pose, ...place(c, g, inside.positionMm, pose), walking: false, strideMm: 0, note: inside.note };
    }
    for (let i = 0; i + 1 < timed.length; i++) {
      const a = timed[i];
      const b = timed[i + 1];
      if ((a.to as number) < t && t < (b.from as number)) {
        const p = findPath(g, a.positionMm, b.positionMm) ?? [a.positionMm, b.positionMm];
        const at = along(g, p, (t - (a.to as number)) / ((b.from as number) - (a.to as number)));
        return { ...base, pose: "standing", positionMm: at.positionMm, heading: at.heading, walking: true, strideMm: at.distMm, note: `между: ${a.note} → ${b.note}` };
      }
    }
  }
  const w = ws.find((x) => x.heightMm) ?? ws[0];
  const pose = poseFromHead(w.heightMm, heightAt(g, w.positionMm[0], w.positionMm[2]));
  const head = w.heightMm ? `; голова на высоте ${(w.heightMm[0] / 1000).toFixed(1).replace(".", ",")}–${(w.heightMm[1] / 1000).toFixed(1).replace(".", ",")} м` : "";
  return { ...base, pose, ...place(c, g, w.positionMm, pose), walking: false, strideMm: 0, note: `${w.note}${head}` };
}
