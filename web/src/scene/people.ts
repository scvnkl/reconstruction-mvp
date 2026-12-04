// Люди в сцене в момент t: кто где стоит, сидит или лежит и как идёт между точками.
// У каждой фигуры свой вид знания, и сцена показывает его по-разному:
//   observed — подтверждённое наблюдение (±2 мин): сплошная фигура;
//   assumed  — переход между двумя наблюдениями одного человека: путь и время — предположение;
//   stated   — так сказано в показаниях (принятое уточнение): только со слов;
//   version  — так утверждает выбранная версия (призрак).
// Только данные дела и состояния: смена case.json меняет людей без правки кода.

import type { Case, Clarification, Hypothesis, Observation } from "../types/generated";
import { type BodyPose, figurePose, onGround } from "./body.ts";
import { placeCenter, placeRect } from "./caseGeometry.ts";
import { type NavGrid, along, findPath, heightAt, isFree, pathLength, snapFree } from "./navigation.ts";
import { clockAt, type Vec3 } from "./units.ts";
import { versionWaypoints, type Waypoint } from "./versions.ts";

export type Pose = "standing" | "sitting" | "lying";
export type FigureKind = "observed" | "assumed" | "stated" | "version";
/** Что делает фигура реконструкции: падает, бьёт, её бьют, толкает, стаскивают со стула, тащит, её тащат, скатывается. */
export type ActionKind = "fall" | "strike" | "struck" | "push" | "pulled" | "drag" | "dragged" | "slide";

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
  /** Действие с ходом k ∈ [0, 1] (реконструкция версии): удар, толчок, падение, волочение. */
  action?: { kind: ActionKind; k: number };
  /** Суставная поза (реконструкция версии): если задана, фигура строится по ней. */
  body?: BodyPose;
  /** Лежит: наклон тела, рад (голова выше таза — плюс). Сидит: наклон корпуса вперёд, рад. */
  pitch?: number;
  lean?: number;
  /** Лежит лицом вниз (упал вперёд). */
  prone?: boolean;
  /** В руке предмет (по версии — орудие). */
  weapon?: boolean;
  /** Путь, который стоит нарисовать пунктиром (переход или версия). */
  route?: Vec3[];
  /** Что человек делает сейчас, коротко («лежит», «толкает», «идёт»), если это есть в данных. Подпись на плане. */
  doing?: string;
  /** Место известно только до зоны (наблюдение, показания): план показывает саму зону, а не одну точку. */
  zone?: string;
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
  if (pose === "lying") return lieWithHead(g, snapFree(g, anchor, anchor[1]));
  const p = snapFree(g, anchor, anchor[1]);
  // стоит лицом к ближайшему предмету обстановки в зоне, иначе — к середине комнаты
  const thing = nearestFurniture(c, p, ["desk", "bench", "sink", "shelf", "fume_hood", "cabinet", "device"], 1100);
  const q = thing ? center(thing) : null;
  return { positionMm: p, heading: q ? Math.atan2(q[0] - p[0], q[2] - p[2]) : towardCenter(c, p) };
}

/** Лежит головой в точке head: тело туда, где хватает места (допуск — одна ступень), таз в свободной клетке;
 * при прочих равных голова у препятствия или ступени — так падают у мебели и лестниц. Наклон — по высоте пола под тазом. */
export function lieWithHead(g: NavGrid, head: Vec3): { positionMm: Vec3; heading: number; pitch: number } {
  const floorHead = heightAt(g, head[0], head[2]);
  let best = { heading: 0, score: -Infinity };
  for (let k = 0; k < 32; k++) {
    const a = (k / 32) * Math.PI * 2;
    const dx = Math.sin(a);
    const dz = Math.cos(a);
    if (!isFree(g, head[0] - dx * 850, head[2] - dz * 850)) continue;
    let free = 0;
    for (let s = 0; s <= 1700; s += 100) {
      const x = head[0] - dx * s;
      const z = head[2] - dz * s;
      if (isFree(g, x, z) && Math.abs(heightAt(g, x, z) - floorHead) < 160) free++;
    }
    const hx = head[0] + dx * 350;
    const hz = head[2] + dz * 350;
    const wall = !isFree(g, hx, hz) || heightAt(g, hx, hz) > floorHead + 30 ? 1 : 0;
    const score = free * 10 + wall * 5;
    if (score > best.score) best = { heading: a, score };
  }
  const dx = Math.sin(best.heading);
  const dz = Math.cos(best.heading);
  const hip: Vec3 = [head[0] - dx * 850, 0, head[2] - dz * 850];
  hip[1] = heightAt(g, hip[0], hip[2]);
  // голова над полом на 110 мм (полтолщины тела); если точка задана выше — приподнята, но не больше чем на 80 мм
  // (лежит на краю ступени или у стены), в воздухе не висит
  const headY = floorHead + 110 + Math.min(80, Math.max(0, head[1] - floorHead - 110));
  const pitch = Math.atan2(headY - (hip[1] + 110), 850);
  return { positionMm: hip, heading: best.heading, pitch };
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
/** Скорость шага, мм/с: по ровному полу и по лестнице. */
export const WALK_MM_S = 1300;
export const STAIRS_MM_S = 650;

/** Сколько секунд идти по пути: на перепадах высоты — медленнее. */
export function walkSeconds(g: NavGrid, route: Vec3[]): number {
  let s = 0;
  for (let i = 1; i < route.length; i++) {
    const [a, b] = [route[i - 1], route[i]];
    const len = Math.hypot(b[0] - a[0], b[2] - a[2]);
    const climb = Math.abs(heightAt(g, b[0], b[2]) - heightAt(g, a[0], a[2]));
    s += len / (climb > 100 ? STAIRS_MM_S : WALK_MM_S);
  }
  return Math.max(1, s);
}

export interface AssumedWalk {
  objectId: string;
  from: number;
  to: number;
  route: Vec3[];
}

/** Переходы между наблюдениями одного человека в сцене: идёт со скоростью шага и приходит к началу второго наблюдения. */
export function assumedWalks(c: Case, g: NavGrid): AssumedWalk[] {
  const out: AssumedWalk[] = [];
  for (const person of c.objects.filter((o) => o.kind === "person")) {
    const obs = c.observations
      .filter((o) => o.objectId === person.id && o.reviewed && o.t !== null)
      .sort((a, b) => (a.t as number) - (b.t as number));
    for (let i = 0; i + 1 < obs.length; i++) {
      const [a, b] = [obs[i], obs[i + 1]];
      if (a.placeId === b.placeId) continue;
      const pa = placeCenter(c, a.placeId);
      const pb = placeCenter(c, b.placeId);
      if (!pa || !pb) continue;
      const route = findPath(g, place(c, g, pa, "standing").positionMm, place(c, g, pb, "standing").positionMm);
      if (!route || pathLength(route) < 1) continue;
      const to = (b.t as number) - OBS_WINDOW_S;
      const from = Math.max((a.t as number) + OBS_WINDOW_S, to - walkSeconds(g, route));
      if (to > from) out.push({ objectId: person.id, from, to, route });
    }
  }
  return out;
}

/** Точка происхождения брызг внутри зоны: голова лежащего — там (если брызги низко и расчёт эксперта уже есть). */
export function originInPlace(c: Case, placeId: string, origins: Record<string, Vec3>, maxHeadMm = 600): Vec3 | null {
  const r = placeRect(c, placeId);
  if (!r || r.coarse) return null;
  const [x0, z0, x1, z1] = r.rect;
  for (const o of Object.values(origins)) {
    if (o[0] >= x0 && o[0] <= x1 && o[2] >= z0 && o[2] <= z1 && o[1] < maxHeadMm + 1500) return o;
  }
  return null;
}

/** Как лежит человек, найденный в зоне: голова в точке происхождения брызг, если она в зоне и низко, иначе — в середине зоны. */
export function lyingIn(c: Case, g: NavGrid, placeId: string, origins: Record<string, Vec3> = {}) {
  const anchor = placeCenter(c, placeId);
  if (!anchor) return null;
  const origin = originInPlace(c, placeId, origins);
  const low = origin && origin[1] - heightAt(g, origin[0], origin[2]) < 600 ? origin : null;
  return lieWithHead(g, low ?? snapFree(g, anchor, anchor[1]));
}

/** Фигура, поставленная на пол и ступени: нога над ступенью выше сгибается в колене, рука или нога лежащего,
 * ушедшая в ступень, ложится на неё. Стоящий и идущий не поднимаются целиком (опора — ступни), лежащий — да. */
export function grounded(g: NavGrid, f: Figure): Figure {
  const body = onGround(figurePose(f), f.positionMm, f.heading, (x, z) => heightAt(g, x, z), f.pose === "lying" ? 1 : 0);
  return { ...f, body };
}

export function figuresAt(
  c: Case,
  g: NavGrid,
  t: number | null,
  clarifications: Clarification[] = [],
  origins: Record<string, Vec3> = {},
): Figure[] {
  if (t === null) return [];
  const out: Figure[] = [];
  const clock = (s: number) => clockAt(c.startClock, s);
  const walks = assumedWalks(c, g);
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
        // лежит там, где брызги низко: голова — в точке происхождения из расчёта эксперта
        const lying = pose === "lying" ? lyingIn(c, g, near.obs.placeId, origins) : null;
        out.push({
          key: `obs-${near.obs.id}`,
          objectId: person.id,
          name,
          kind: "observed",
          pose,
          ...(lying ?? place(c, g, near.anchor, pose)),
          walking: false,
          strideMm: 0,
          title: `${name}, ${clock(near.obs.t as number)}`,
          note: `${placeLabel(c, near.obs.placeId)}${posePhrase[pose]}`,
          doing: posePhrase[pose].replace(", ", "") || undefined,
          zone: near.obs.placeId,
        });
      }
      continue; // вне сцены (проходная, улица) — человек в списке «Вне сцены», не в комнате
    }

    // 2. Между двумя наблюдениями в сцене — предполагаемый переход со скоростью шага, в конце пропуска
    const i = timed.findIndex((x, k) => k + 1 < timed.length && (x.obs.t as number) < t && t < (timed[k + 1].obs.t as number));
    if (i >= 0) {
      const a = timed[i];
      const b = timed[i + 1];
      if (a.anchor && b.anchor) {
        const ca = clock(a.obs.t as number);
        const cb = clock(b.obs.t as number);
        const walk = walks.find((w) => w.objectId === person.id && w.to === (b.obs.t as number) - OBS_WINDOW_S);
        const base = { key: `between-${a.obs.id}`, objectId: person.id, name, kind: "assumed" as const, pose: "standing" as const, title: name };
        if (walk && t >= walk.from) {
          const at = along(g, walk.route, (t - walk.from) / (walk.to - walk.from));
          out.push({ ...base, positionMm: at.positionMm, heading: at.heading, walking: true, strideMm: at.distMm, note: `переход ${ca} → ${cb}: путь и время неизвестны`, route: walk.route, doing: "переход" });
        } else {
          out.push({ ...base, ...place(c, g, a.anchor, "standing"), walking: false, strideMm: 0, note: `после ${ca} место неизвестно, показано последнее известное`, doing: `последний раз в ${ca}`, zone: a.obs.placeId });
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
      doing: speaker ? `со слов: ${speaker}` : undefined,
      zone: claim.placeId,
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
