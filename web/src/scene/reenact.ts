// Реконструкция события по выбранной версии: кто, где и как получил травму, кто был рядом, куда его переместили.
// Всё берётся из предсказаний версии и данных дела, ничего не задано под конкретное дело:
//   место и высота головы при ударе  — blood_origin (если эксперт уже посчитал брызги и точка в этой зоне — она);
//   поза в момент удара              — по высоте головы над полом: низко — падение, на высоте сидящего — удар сидя;
//   второй человек                    — присутствие другого человека в версии (at / sometime / throughout)
//                                       или проникновение через проём (clearance) — тогда «неизвестный»;
//   перемещение после удара           — drip_direction (капли от зоны к зоне): его тащат;
//   орудие в руке                     — предварительная проба на предмете (presumptive_test по образцу с предмета);
//   время                             — из версии, если она его называет; иначе сразу после последнего наблюдения
//                                       пострадавшего на ногах и до наблюдения, где он лежит.
// Время, путь и движения — предположение версии, сцена так их и подписывает.

import type { Case, Hypothesis } from "../types/generated";
import { placeCenter, placeRect } from "./caseGeometry.ts";
import { type NavGrid, along, findPath, heightAt, isFree, pathLength, snapFree } from "./navigation.ts";
import { type ActionKind, type Figure, OBS_WINDOW_S, type Pose, lieWithHead, lyingIn, place, walkSeconds } from "./people.ts";
import { clockAt, type Vec3 } from "./units.ts";

type SegKind = "stand" | "sit" | "walk" | "lie" | "slide" | ActionKind;

export interface Segment {
  from: number;
  to: number;
  kind: SegKind;
  pos: Vec3;
  heading: number;
  /** Путь для ходьбы и волочения. */
  path?: Vec3[];
  /** Идёт спиной вперёд (тащит). */
  backwards?: boolean;
  pitch?: number;
  /** Скатывается: поворот и наклон тела в конце пути. */
  headingTo?: number;
  pitchTo?: number;
  /** Падает: где окажется таз, когда ляжет. */
  lieAt?: Vec3;
  lean?: number;
  /** Наклон в начале и в конце оседания. */
  leanTo?: number;
  prone?: boolean;
  note: string;
}

export interface Actor {
  key: string;
  objectId: string | null;
  name: string;
  role: "victim" | "attacker";
  weapon: boolean;
  segments: Segment[];
}

export interface Reenactment {
  hypothesisId: string;
  /** Момент удара и где голова в этот момент. */
  impactT: number;
  head: Vec3;
  kind: "fall" | "push" | "strike";
  actors: Actor[];
  /** Отрезки времени, где что-то движется: плеер идёт по ним в реальном времени. */
  spans: [number, number][];
  /** Лужа под головой лежащего: где и с какого момента растёт. */
  pool: { at: Vec3; from: number } | null;
  /** Капли по пути волочения или скатывания: где и когда упала каждая. */
  trail: { at: Vec3; t: number }[];
  summary: string;
  /** Что показать камере: середина всех мест события и его размах, мм. */
  view: { center: Vec3; radius: number; from: [number, number] };
}

const FALL_S = 0.9;
const STRIKE_S = 0.8;
const PUSH_S = 0.6;
const SLUMP_S = 1.4;
const DRAG_MM_S = 450;

const shortName = (label: string) => label.split(",")[0].trim();
const dir = (h: number): [number, number] => [Math.sin(h), Math.cos(h)];

/** Пострадавший: тот, кого наблюдали лежащим; иначе тот, у кого в подписи «пострадавший». */
export function victimOf(c: Case): string | null {
  const lying = c.observations
    .filter((o) => o.pose === "lying" && o.t !== null)
    .sort((a, b) => (b.t as number) - (a.t as number))[0];
  if (lying) return lying.objectId;
  return c.objects.find((o) => o.kind === "person" && /пострадав/i.test(o.label))?.id ?? null;
}

function inRect(c: Case, placeId: string, p: readonly number[]): boolean {
  const r = placeRect(c, placeId);
  if (!r || r.coarse) return false;
  const [x0, z0, x1, z1] = r.rect;
  return p[0] >= x0 && p[0] <= x1 && p[2] >= z0 && p[2] <= z1;
}

/** Где дверь или проём: оттуда входит и туда уходит второй человек, если его место не названо. */
function entryPoint(c: Case, g: NavGrid, viaOpening: string | null): Vec3 {
  const op = viaOpening ? c.openings.find((o) => o.id === viaOpening) : null;
  if (op?.anchorMm) return snapFree(g, [op.anchorMm[0], 0, op.anchorMm[2]], 0);
  const door = c.furniture.find((f) => f.model === "door");
  if (door) return snapFree(g, [(door.minMm[0] + door.maxMm[0]) / 2, 0, (door.minMm[2] + door.maxMm[2]) / 2], 0);
  return snapFree(g, [c.roomMm.width / 2, 0, c.roomMm.depth / 2], 0);
}

function chairNear(c: Case, p: readonly number[]) {
  return c.furniture
    .filter((f) => f.model === "chair")
    .map((f) => ({ f, d: Math.hypot((f.minMm[0] + f.maxMm[0]) / 2 - p[0], (f.minMm[2] + f.maxMm[2]) / 2 - p[2]) }))
    .filter((x) => x.d < 1500)
    .sort((a, b) => a.d - b.d)[0]?.f;
}

/** Путь с запасным вариантом: если дойти нельзя — по прямой. */
const route = (g: NavGrid, a: Vec3, b: Vec3): Vec3[] => findPath(g, a, b) ?? [a, b];

export function reenact(c: Case, g: NavGrid, h: Hypothesis, origins: Record<string, Vec3> = {}): Reenactment | null {
  const victimId = victimOf(c);
  const victim = c.objects.find((o) => o.id === victimId);
  const impact = h.predictions.find((p) => p.expect && p.claim.kind === "blood_origin" && p.claim.placeId);
  if (!victim || !impact || impact.claim.kind !== "blood_origin" || !impact.claim.placeId) return null;
  const imp = impact.claim;
  const impPlace = imp.placeId as string;
  const anchor = placeCenter(c, impPlace);
  if (!anchor) return null;
  const band = (imp.heightMm ?? [1000, 1600]) as [number, number];

  // Голова в момент удара: точка из расчёта эксперта, если она в зоне версии и на её высоте; иначе — зона и середина высоты
  const computed = origins[imp.patternId];
  const fits = computed && inRect(c, impPlace, computed) && computed[1] >= band[0] - 150 && computed[1] <= band[1] + 150;
  const head: Vec3 = fits ? [...computed] : [anchor[0], (band[0] + band[1]) / 2, anchor[2]];
  const floorAtHead = heightAt(g, head[0], head[2]);
  const rel = head[1] - floorAtHead;
  const posture: Pose = rel < 600 ? "lying" : rel < 1450 ? "sitting" : "standing";

  // Второй человек
  const presence = h.predictions
    .filter((p) => p.expect && (p.claim.kind === "at" || p.claim.kind === "sometime" || p.claim.kind === "throughout"))
    .map((p) => p.claim as Extract<typeof p.claim, { objectId: string }>)
    .filter((cl) => cl.objectId !== victim.id && c.objects.find((o) => o.id === cl.objectId)?.kind === "person");
  const atImpact = presence.find((cl) => cl.placeId === impPlace);
  const attackerClaim = atImpact ?? presence[0] ?? null;
  const clearance = h.predictions.find((p) => p.expect && p.claim.kind === "clearance");
  const viaOpening = clearance && clearance.claim.kind === "clearance" ? clearance.claim.openingId : null;
  const hasAttacker = !!attackerClaim || !!viaOpening;
  const attackerObj = attackerClaim ? c.objects.find((o) => o.id === attackerClaim.objectId) : null;
  const weapon = h.predictions.some((p) => {
    if (!p.expect || p.claim.kind !== "presumptive_test") return false;
    const sid = p.claim.sampleId;
    const smp = c.samples.find((s) => s.id === sid);
    return !!smp?.objectId && c.objects.find((o) => o.id === smp.objectId)?.kind === "item";
  });

  const drip = h.predictions.find((p) => p.expect && p.claim.kind === "drip_direction");
  const dragTo = drip && drip.claim.kind === "drip_direction" ? drip.claim.toPlaceId : null;

  // Наблюдения пострадавшего: последнее «на ногах» до события и первое «лежит»
  const vObs = c.observations
    .filter((o) => o.objectId === victim.id && o.reviewed && o.t !== null)
    .sort((a, b) => (a.t as number) - (b.t as number));
  const firstLying = vObs.find((o) => o.pose === "lying");
  const upright = vObs.filter((o) => o.pose !== "lying" && (!firstLying || (o.t as number) < (firstLying.t as number)));
  const lastUp = upright[upright.length - 1];
  const lastUpPos = lastUp ? placeCenter(c, lastUp.placeId) : null;
  let start: Vec3 = lastUpPos ? place(c, g, lastUpPos, "standing").positionMm : snapFree(g, anchor, anchor[1]);
  let L = lastUp ? (lastUp.t as number) + OBS_WINDOW_S : 0;
  const attackerFrom = attackerClaim && attackerClaim.kind !== "at" ? attackerClaim.from : null;
  if (attackerFrom !== null && !atImpact) L = Math.max(L, attackerFrom);
  const U = firstLying ? (firstLying.t as number) - OBS_WINDOW_S : (c.durationS ?? L + 600);

  // ---------- поза и место пострадавшего в момент удара ----------
  const victimSegs: Segment[] = [];
  const attackerSegs: Segment[] = [];
  const vName = shortName(victim.label);
  const aName = attackerObj ? shortName(attackerObj.label) : "неизвестный";
  let kind: Reenactment["kind"];
  let T: number;
  let lieHip: Vec3;
  let lieHeading: number;
  let liePitch = 0;
  let lieProne = false;
  let pool: Vec3;
  let poolStart = 0;
  /** Линия действия (кто на кого падает или замахивается): камера встаёт сбоку от неё. */
  let axis = 0;
  const trail: { at: Vec3; t: number }[] = [];
  const entry = entryPoint(c, g, viaOpening);

  if (posture === "lying") {
    // падение: голова касается пола или ступени в точке удара.
    // Толкнули — падает вперёд по ходу движения, лицом вниз; сам — навзничь, голова туда, где есть место.
    kind = hasAttacker ? "push" : "fall";
    const approach = route(g, start, snapFree(g, head, floorAtHead));
    const d = travelDir(approach);
    const lie = (kind === "push" && d && lieAlong(g, head, d)) || lieWithHead(g, head);
    const u = dir(lie.heading); // от таза к голове
    const feetXZ = [head[0] - u[0] * 1750, head[2] - u[1] * 1750];
    const feetY = heightAt(g, feetXZ[0], feetXZ[1]);
    const feet = snapFree(g, [feetXZ[0], feetY, feetXZ[1]], feetY);
    const facing = kind === "push" ? lie.heading : lie.heading + Math.PI;
    axis = facing;
    const walk = route(g, start, feet);
    const walkS = pathLength(walk) > 200 ? walkSeconds(g, walk) : 0;
    const timed = atImpact ? (atImpact.kind === "at" ? atImpact.t : atImpact.from) : null;
    T = timed ?? Math.min(Math.max(L + walkS + FALL_S + 3, L), Math.max(L, U - 30));
    const fallStart = T - FALL_S;
    const walkEnd = fallStart - (kind === "push" ? PUSH_S + 0.4 : 0.5);
    const walkStart = walkEnd - walkS;
    victimSegs.push({ from: -Infinity, to: walkStart, kind: "stand", pos: start, heading: walk.length > 1 ? Math.atan2(walk[1][0] - walk[0][0], walk[1][2] - walk[0][2]) : facing, note: "до события" });
    if (walkS) victimSegs.push({ from: walkStart, to: walkEnd, kind: "walk", pos: start, heading: 0, path: walk, note: "идёт" });
    victimSegs.push({ from: walkEnd, to: fallStart, kind: "stand", pos: feet, heading: facing, note: kind === "push" ? "его толкают в спину" : "оступается" });
    victimSegs.push({ from: fallStart, to: T, kind: kind === "push" ? "fall_forward" : "fall_back", pos: feet, heading: facing, lieAt: lie.positionMm, pitch: lie.pitch, note: "падает" });
    lieHip = lie.positionMm;
    lieHeading = lie.heading;
    liePitch = lie.pitch;
    lieProne = kind === "push";
    pool = head;
    let poolFrom = T;
    // после удара тело скатывается туда, где его нашли (если нашли ниже, в другой зоне, и капель от волочения версия не называет)
    if (firstLying && firstLying.placeId !== impPlace && !dragTo) {
      const found = lyingIn(c, g, firstLying.placeId, origins);
      if (found && found.positionMm[1] < lieHip[1] - 300) {
        const path = route(g, lieHip, found.positionMm);
        const slideS = Math.max(1.2, pathLength(path) / 1400);
        victimSegs.push({ from: T, to: T + 0.6, kind: "lie", pos: lieHip, heading: lieHeading, pitch: liePitch, prone: lieProne, note: "ударяется головой" });
        victimSegs.push({ from: T + 0.6, to: T + 0.6 + slideS, kind: "slide", pos: lieHip, heading: lieHeading, path, pitch: liePitch, headingTo: found.heading, pitchTo: found.pitch, prone: lieProne, note: "скатывается вниз" });
        trail.push(...dropsAlong(path, T + 0.6, T + 0.6 + slideS));
        const fu = dir(found.heading);
        pool = [found.positionMm[0] + fu[0] * 850, found.positionMm[1], found.positionMm[2] + fu[1] * 850];
        poolFrom = T + 0.6 + slideS;
        lieHip = found.positionMm;
        lieHeading = found.heading;
        liePitch = found.pitch;
      }
    }
    victimSegs.push({ from: poolFrom, to: Infinity, kind: "lie", pos: lieHip, heading: lieHeading, pitch: liePitch, prone: lieProne, note: "лежит" });
    poolStart = poolFrom;
    if (hasAttacker) {
      // второй человек сзади, на расстоянии вытянутых рук; толкает в спину
      const f = dir(facing);
      const bx = feet[0] - f[0] * 600;
      const bz = feet[2] - f[1] * 600;
      const behind = snapFree(g, [bx, heightAt(g, bx, bz), bz], heightAt(g, bx, bz));
      const aStart = attackerStart(c, g, attackerObj?.id ?? null, attackerClaim, entry, fallStart);
      const aWalk = route(g, aStart, behind);
      const aWalkS = pathLength(aWalk) > 200 ? walkSeconds(g, aWalk) : 0;
      const pushStart = fallStart - PUSH_S;
      if (aWalkS) attackerSegs.push({ from: pushStart - aWalkS - 1, to: pushStart - 1, kind: "walk", pos: aStart, heading: 0, path: aWalk, note: "подходит сзади" });
      attackerSegs.push({ from: aWalkS ? pushStart - 1 : -Infinity, to: pushStart, kind: "stand", pos: behind, heading: facing, note: "сзади" });
      attackerSegs.push({ from: pushStart, to: fallStart + 0.3, kind: "push", pos: behind, heading: facing, note: "толкает" });
      attackerSegs.push({ from: fallStart + 0.3, to: T + 6, kind: "stand", pos: behind, heading: facing, note: "стоит" });
      const out = route(g, behind, aStart);
      if (pathLength(out) > 200) attackerSegs.push({ from: T + 6, to: T + 6 + walkSeconds(g, out), kind: "walk", pos: behind, heading: 0, path: out, note: "уходит" });
    }
  } else {
    // удар: сидя (голова на высоте сидящего) или стоя; дальше оседает, и если есть капли — его тащат
    kind = "strike";
    const chair = posture === "sitting" ? chairNear(c, head) : null;
    let pos: Vec3;
    let heading: number;
    let lean = 0;
    if (posture === "sitting") {
      // таз на сиденье, корпус наклонён так, чтобы голова оказалась в точке удара (длина корпуса до головы — 750 мм)
      // голова — на 750 мм от тазобедренного сустава, сустав на 70 мм выше сиденья; наклон — по высоте головы
      const seatY = chair ? Math.min(480, chair.maxMm[1] * 0.5) : floorAtHead;
      const cx = chair ? (chair.minMm[0] + chair.maxMm[0]) / 2 : head[0];
      const cz = chair ? (chair.minMm[2] + chair.maxMm[2]) / 2 : head[2];
      const flat = Math.hypot(head[0] - cx, head[2] - cz);
      heading = flat > 50 ? Math.atan2(head[0] - cx, head[2] - cz) : place(c, g, head, "sitting").heading;
      const torso = 750;
      lean = Math.acos(Math.min(1, Math.max(0.35, (head[1] - seatY - 70) / torso)));
      const reach = Math.sin(lean) * torso;
      pos = [head[0] - Math.sin(heading) * reach, seatY, head[2] - Math.cos(heading) * reach];
    } else {
      pos = snapFree(g, [head[0], floorAtHead, head[2]], floorAtHead);
      heading = place(c, g, pos, "standing").heading;
    }
    const toStart = route(g, start, posture === "sitting" ? snapFree(g, pos, floorAtHead) : pos);
    const walkS = pathLength(toStart) > 300 ? walkSeconds(g, toStart) : 0;
    const f = dir(heading);
    axis = heading;
    // нападающий — сзади и чуть сбоку (правой рукой), на длине руки с предметом
    const side: [number, number] = [f[1], -f[0]];
    const strikeAt = snapFree(g, [pos[0] - f[0] * 450 + side[0] * 300, floorAtHead, pos[2] - f[1] * 450 + side[1] * 300], floorAtHead);
    const strikeHeading = Math.atan2(head[0] - strikeAt[0], head[2] - strikeAt[2]);
    const aStart = attackerStart(c, g, attackerObj?.id ?? null, attackerClaim, entry, L);
    const aWalk = route(g, aStart, strikeAt);
    const aWalkS = walkSeconds(g, aWalk);
    T = Math.min(Math.max(L + Math.max(walkS, aWalkS) + 8, L), Math.max(L, U - 60));
    const sitFrom = T - Math.max(walkS, aWalkS) - 6;
    if (walkS) {
      victimSegs.push({ from: -Infinity, to: sitFrom - walkS, kind: "stand", pos: start, heading: 0, note: "до события" });
      victimSegs.push({ from: sitFrom - walkS, to: sitFrom, kind: "walk", pos: start, heading: 0, path: toStart, note: "идёт" });
    }
    victimSegs.push({ from: walkS ? sitFrom : -Infinity, to: T, kind: posture === "sitting" ? "sit" : "stand", pos, heading, lean, note: posture === "sitting" ? "сидит, наклонившись к столу" : "стоит" });
    attackerSegs.push({ from: T - STRIKE_S - aWalkS - 2, to: T - STRIKE_S - 2, kind: "walk", pos: aStart, heading: 0, path: aWalk, note: "подходит сзади" });
    attackerSegs.push({ from: T - STRIKE_S - 2, to: T - STRIKE_S * 0.7, kind: "stand", pos: strikeAt, heading: strikeHeading, note: "сзади" });
    // удар достигает головы на 70 % замаха
    attackerSegs.push({ from: T - STRIKE_S * 0.7, to: T + STRIKE_S * 0.3, kind: "strike", pos: strikeAt, heading: strikeHeading, note: weapon ? "удар предметом" : "удар" });
    // сидя — оседает на стол; стоя — падает вперёд (удар сзади)
    const fallen = posture === "sitting" ? null : (lieAlong(g, [pos[0] + f[0] * 1750, floorAtHead, pos[2] + f[1] * 1750], f) ?? lieWithHead(g, snapFree(g, [pos[0] + f[0] * 1750, floorAtHead, pos[2] + f[1] * 1750], floorAtHead)));
    if (fallen) victimSegs.push({ from: T, to: T + FALL_S, kind: "fall_forward", pos, heading, lieAt: fallen.positionMm, pitch: fallen.pitch, note: "падает" });
    else victimSegs.push({ from: T, to: T + SLUMP_S, kind: "slump", pos, heading, lean, leanTo: 1.25, note: "оседает" });
    const down = fallen ? T + FALL_S : T + SLUMP_S;

    if (dragTo) {
      // конец пути — там, где его нашли (та же поза, что у наблюдения), иначе в зоне, куда ведут капли
      const end = (firstLying ? lyingIn(c, g, firstLying.placeId, origins) : null) ?? lyingIn(c, g, dragTo, origins) ?? lieWithHead(g, snapFree(g, pos, floorAtHead));
      const u = dir(end.heading);
      const endHead: Vec3 = [end.positionMm[0] + u[0] * 850, end.positionMm[1], end.positionMm[2] + u[1] * 850];
      // тащат за плечи: голова впереди, нападающий идёт спиной вперёд в 500 мм за головой
      const from = snapFree(g, [pos[0], floorAtHead, pos[2]], floorAtHead);
      const path = [[pos[0], floorAtHead, pos[2]] as Vec3, ...route(g, from, end.positionMm)];
      const dragS = Math.max(3, pathLength(path) / DRAG_MM_S);
      const d0 = down + 4;
      if (fallen) victimSegs.push({ from: down, to: d0, kind: "lie", pos: fallen.positionMm, heading, pitch: fallen.pitch, prone: true, note: "без сознания" });
      else victimSegs.push({ from: down, to: d0, kind: "sit", pos, heading, lean: 1.25, note: "без сознания" });
      victimSegs.push({ from: d0, to: d0 + dragS, kind: "dragged", pos: from, heading: 0, path, headingTo: end.heading, pitchTo: end.pitch, note: "его тащат" });
      const aPath = path.map((p) => [...p] as Vec3);
      attackerSegs.push({ from: T + STRIKE_S * 0.3, to: d0 - 1, kind: "stand", pos: strikeAt, heading: strikeHeading, note: "стоит" });
      attackerSegs.push({ from: d0 - 1, to: d0, kind: "walk", pos: strikeAt, heading: 0, path: [strikeAt, from], note: "подходит" });
      attackerSegs.push({ from: d0, to: d0 + dragS, kind: "drag", pos: from, heading: 0, path: aPath, backwards: true, note: "тащит" });
      const out = route(g, endHead, entry);
      attackerSegs.push({ from: d0 + dragS + 2, to: d0 + dragS + 2 + walkSeconds(g, out), kind: "walk", pos: endHead, heading: 0, path: out, note: "уходит" });
      trail.push(...dropsAlong(path, d0, d0 + dragS));
      lieHip = end.positionMm;
      lieHeading = end.heading;
      liePitch = end.pitch;
      pool = endHead;
      poolStart = d0 + dragS;
      victimSegs.push({ from: d0 + dragS, to: Infinity, kind: "lie", pos: lieHip, heading: lieHeading, pitch: liePitch, note: "лежит" });
    } else {
      if (fallen) {
        lieHip = fallen.positionMm;
        lieHeading = fallen.heading;
        liePitch = fallen.pitch;
        const u = dir(fallen.heading);
        pool = [lieHip[0] + u[0] * 850, lieHip[1], lieHip[2] + u[1] * 850];
        victimSegs.push({ from: down, to: Infinity, kind: "lie", pos: lieHip, heading: lieHeading, pitch: liePitch, prone: true, note: "лежит" });
      } else {
        lieHip = pos;
        lieHeading = heading;
        pool = head;
        victimSegs.push({ from: down, to: Infinity, kind: "sit", pos, heading, lean: 1.25, note: "без сознания" });
      }
      poolStart = down;
      const out = route(g, strikeAt, entry);
      attackerSegs.push({ from: T + STRIKE_S * 0.3, to: T + 5, kind: "stand", pos: strikeAt, heading: strikeHeading, note: "стоит" });
      attackerSegs.push({ from: T + 5, to: T + 5 + walkSeconds(g, out), kind: "walk", pos: strikeAt, heading: 0, path: out, note: "уходит" });
    }
  }


  const actors: Actor[] = [{ key: `v-${h.id}`, objectId: victim.id, name: vName, role: "victim", weapon: false, segments: victimSegs }];
  if (hasAttacker) actors.push({ key: `a-${h.id}`, objectId: attackerObj?.id ?? null, name: aName, role: "attacker", weapon: kind === "strike" && weapon, segments: attackerSegs });

  const moving = new Set<SegKind>(["walk", "strike", "push", "fall_back", "fall_forward", "slump", "drag", "dragged", "slide"]);
  const raw = actors.flatMap((a) => a.segments.filter((s) => moving.has(s.kind) && Number.isFinite(s.from) && Number.isFinite(s.to)).map((s) => [s.from - 1.5, s.to + 1.5] as [number, number]));
  raw.sort((a, b) => a[0] - b[0]);
  const spans: [number, number][] = [];
  for (const r of raw) {
    const last = spans[spans.length - 1];
    if (last && r[0] <= last[1] + 3) last[1] = Math.max(last[1], r[1]);
    else spans.push([...r]);
  }
  const clock = clockAt(c.startClock, T);
  const what = kind === "fall" ? "падение" : kind === "push" ? `толчок (${aName})` : `удар${weapon ? " предметом" : ""} (${aName})`;
  return {
    hypothesisId: h.id,
    impactT: T,
    head,
    kind,
    actors,
    spans,
    pool: { at: pool, from: poolStart },
    trail,
    summary: `${what} около ${clock}${fits ? ", голова — в точке из расчёта брызг" : ""}`,
    view: viewOf(c, [head, pool, ...actors.flatMap((a) => a.segments.filter((s) => Number.isFinite(s.from) && s.kind !== "walk").map((s) => s.pos))], axis),
  };
}

/** Откуда идёт второй человек: где его последний раз видели в сцене до события; иначе место, где версия его называет
 * (если это не вся комната); иначе дверь или проём. */
function attackerStart(c: Case, g: NavGrid, id: string | null, cl: { placeId: string } | null, entry: Vec3, t: number): Vec3 {
  const seen = id
    ? c.observations
        .filter((o) => o.objectId === id && o.reviewed && o.t !== null && (o.t as number) <= t + OBS_WINDOW_S && placeRect(c, o.placeId) && !placeRect(c, o.placeId)!.coarse)
        .sort((a, b) => (b.t as number) - (a.t as number))[0]
    : null;
  const sp = seen ? placeCenter(c, seen.placeId) : null;
  if (sp) return place(c, g, sp, "standing").positionMm;
  const p = cl ? placeCenter(c, cl.placeId) : null;
  const r = cl ? placeRect(c, cl.placeId) : null;
  const whole = r && !r.coarse && (r.rect[2] - r.rect[0]) * (r.rect[3] - r.rect[1]) >= 0.9 * c.roomMm.width * c.roomMm.depth;
  return p && r && !r.coarse && !whole ? snapFree(g, p, p[1]) : entry;
}

/** Направление движения в конце пути (по последним ~800 мм). */
function travelDir(path: Vec3[]): [number, number] | null {
  if (path.length < 2) return null;
  const b = path[path.length - 1];
  let a = path[path.length - 2];
  for (let i = path.length - 2; i >= 0; i--) {
    a = path[i];
    if (Math.hypot(b[0] - a[0], b[2] - a[2]) >= 800) break;
  }
  const len = Math.hypot(b[0] - a[0], b[2] - a[2]);
  return len > 100 ? [(b[0] - a[0]) / len, (b[2] - a[2]) / len] : null;
}

/** Лежит головой в head, телом против направления d (упал вперёд по ходу). null — сзади нет места. */
function lieAlong(g: NavGrid, head: Vec3, d: [number, number]) {
  for (let s = 300; s <= 1700; s += 200) if (!isFree(g, head[0] - d[0] * s, head[2] - d[1] * s)) return null;
  const hip: Vec3 = [head[0] - d[0] * 850, 0, head[2] - d[1] * 850];
  hip[1] = heightAt(g, hip[0], hip[2]);
  const fh = heightAt(g, head[0], head[2]);
  const headY = fh + 110 + Math.min(80, Math.max(0, head[1] - fh - 110));
  return { positionMm: hip, heading: Math.atan2(d[0], d[1]), pitch: Math.atan2(headY - (hip[1] + 110), 850) };
}

/** Что показать камере: середина мест события, размах и сторона — поперёк линии действия, ближе к середине комнаты,
 * чтобы нападающий не заслонял пострадавшего. */
function viewOf(c: Case, points: Vec3[], axis: number): Reenactment["view"] {
  const { center, radius } = extent(points);
  const a: [number, number] = [Math.cos(axis), -Math.sin(axis)];
  const toMid = [c.roomMm.width / 2 - center[0], c.roomMm.depth / 2 - center[2]];
  const from: [number, number] = a[0] * toMid[0] + a[1] * toMid[1] >= 0 ? a : [-a[0], -a[1]];
  return { center, radius, from };
}

function extent(points: Vec3[]): { center: Vec3; radius: number } {
  const lo = [0, 1, 2].map((i) => Math.min(...points.map((p) => p[i])));
  const hi = [0, 1, 2].map((i) => Math.max(...points.map((p) => p[i])));
  const center: Vec3 = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2];
  return { center, radius: Math.max(800, Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2) };
}

function dropsAlong(path: Vec3[], t0: number, t1: number): { at: Vec3; t: number }[] {
  const out: { at: Vec3; t: number }[] = [];
  const total = pathLength(path);
  for (let d = 250; d < total; d += 280) {
    let left = d;
    for (let i = 1; i < path.length; i++) {
      const seg = Math.hypot(path[i][0] - path[i - 1][0], path[i][2] - path[i - 1][2]);
      if (left <= seg) {
        const k = seg ? left / seg : 0;
        // голова на 850 мм впереди таза: капли — под ней, по ходу движения
        const dx = path[i][0] - path[i - 1][0];
        const dz = path[i][2] - path[i - 1][2];
        const n = Math.hypot(dx, dz) || 1;
        out.push({ at: [path[i - 1][0] + dx * k + (dx / n) * 850, path[i - 1][1], path[i - 1][2] + dz * k + (dz / n) * 850], t: t0 + ((t1 - t0) * d) / total });
        break;
      }
      left -= seg;
    }
  }
  return out;
}

const ease = (k: number) => k * k;
const smooth = (a: number, b: number, k: number) => {
  const x = Math.min(1, Math.max(0, (k - a) / (b - a)));
  return x * x * (3 - 2 * x);
};
/** Поворот от a к b по короткой дуге. */
const turn = (a: number, b: number, k: number) => {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * k;
};

/** Фигуры реконструкции в момент t. null у t — показать кадр удара. */
export function reenactAt(r: Reenactment, g: NavGrid, t: number | null, hTitle: string): Figure[] {
  const at = t ?? r.impactT;
  const out: Figure[] = [];
  for (const a of r.actors) {
    const seg = a.segments.find((s) => s.from <= at && at < s.to);
    if (!seg) continue;
    const k = Number.isFinite(seg.from) && Number.isFinite(seg.to) ? Math.min(1, Math.max(0, (at - seg.from) / (seg.to - seg.from))) : 1;
    const base: Figure = {
      key: a.key,
      objectId: a.objectId,
      name: a.name,
      kind: "version",
      pose: "standing",
      positionMm: seg.pos,
      heading: seg.heading,
      walking: false,
      strideMm: 0,
      title: `${a.name} · ${r.hypothesisId}`,
      note: `${seg.note} — по версии «${hTitle}»`,
      weapon: a.weapon,
    };
    switch (seg.kind) {
      case "walk":
      case "drag": {
        const p = along(g, seg.path!, k);
        if (seg.kind === "drag") {
          // тащит за плечи, идёт спиной вперёд: стоит у головы, лицом к телу
          out.push({ ...base, positionMm: shift(g, p.positionMm, p.heading, 1150), heading: p.heading + Math.PI, walking: true, strideMm: p.distMm * 0.6, action: { kind: "drag", k }, route: seg.path });
        } else {
          out.push({ ...base, positionMm: p.positionMm, heading: p.heading, walking: true, strideMm: p.distMm, route: seg.path });
        }
        break;
      }
      case "dragged":
      case "slide": {
        const p = along(g, seg.path!, seg.kind === "slide" ? 1 - (1 - k) * (1 - k) : k);
        const start = seg.kind === "slide" ? seg.heading : p.heading;
        const w = seg.kind === "slide" ? smooth(0, 1, k) : smooth(0.7, 1, k);
        out.push({
          ...base,
          pose: "lying",
          positionMm: p.positionMm,
          heading: seg.headingTo === undefined ? start : turn(start, seg.headingTo, w),
          pitch: (seg.pitch ?? 0) + ((seg.pitchTo ?? 0) - (seg.pitch ?? 0)) * w,
          prone: seg.prone,
          action: { kind: "dragged", k },
          route: seg.path,
        });
        break;
      }
      case "sit":
        out.push({ ...base, pose: "sitting", lean: seg.lean ?? 0 });
        break;
      case "slump":
        out.push({ ...base, pose: "sitting", lean: (seg.lean ?? 0) + ((seg.leanTo ?? 1.2) - (seg.lean ?? 0)) * smooth(0, 1, k), action: { kind: "slump", k } });
        break;
      case "lie":
        out.push({ ...base, pose: "lying", pitch: seg.pitch, prone: seg.prone });
        break;
      case "fall_back":
      case "fall_forward": {
        // поворот вокруг ступней; ступни съезжают туда, откуда тело ляжет ровно в позу «лежит»
        const e = ease(k);
        const sg = seg.kind === "fall_forward" ? 1 : -1;
        const f = dir(seg.heading);
        const p = seg.pitch ?? 0;
        const end = seg.lieAt ?? seg.pos;
        const pivotEnd: Vec3 = [end[0] - sg * f[0] * 900 * Math.cos(p), end[1] - 900 * Math.sin(p), end[2] - sg * f[1] * 900 * Math.cos(p)];
        const pos: Vec3 = [seg.pos[0] + (pivotEnd[0] - seg.pos[0]) * e, seg.pos[1] + (pivotEnd[1] - seg.pos[1]) * e, seg.pos[2] + (pivotEnd[2] - seg.pos[2]) * e];
        out.push({ ...base, positionMm: pos, pitch: p, action: { kind: seg.kind, k: e } });
        break;
      }
      case "strike":
      case "push":
      case "reach":
        out.push({ ...base, action: { kind: seg.kind, k } });
        break;
      default:
        out.push(base);
    }
  }
  return out;
}
function shift(g: NavGrid, p: Vec3, heading: number, mm: number): Vec3 {
  const x = p[0] + Math.sin(heading) * mm;
  const z = p[2] + Math.cos(heading) * mm;
  return isFree(g, x, z) ? [x, heightAt(g, x, z), z] : p;
}
