// Реконструкция события по выбранной версии: кто, где и как получил травму, кто был рядом, куда его переместили.
// Механизм травмы, его причина (стремянка, ступени, толчок), фазы движения, углы и тайминги приходят из физики
// сервера (EventPlan, /api/cases/{id}/physics). Здесь — только где стоять и куда идти по сетке пола и какая
// суставная поза в каждый момент (motion.ts). Всё берётся из версии, плана и данных дела, ничего не задано под дело:
//   место и высота головы при ударе — план (точка из расчёта брызг, если она в зоне версии), иначе зона версии;
//   как падает                      — механизм плана: споткнулся, поскользнулся, оступился на ступенях,
//                                     упал со стремянки, толкнули, потерял сознание; удар сидя, стоя или лёжа;
//   второй человек                  — присутствие другого человека в версии или проникновение через проём;
//   перемещение после удара         — капли (drip_direction): его тащат рывками; ниже по лестнице — скатился;
//   время                           — из версии, если она его называет; иначе сразу после последнего наблюдения
//                                     пострадавшего на ногах и до наблюдения, где он лежит.
// Время, путь и движения — предположение версии, сцена так их и подписывает.

import type { Case, EventPlan, Hypothesis } from "../types/generated";
import { type BodyPose, HEAD_R, LIE_HEAD, LIE_HIP, LIE_Y, add, bodyPoints, figurePose, lerpPose, lieBackPose, liePose, onGround, ry, smooth, standPose, sub, toWorld } from "./body.ts";
import { placeCenter, placeRect } from "./caseGeometry.ts";
import {
  type FallSpec, type StrikeTiming, draggedPose, draggerPose, fallDuration, fallPose, groundWeight, jerky, phaseTimes,
  pulledOffChair, shovePose, slumped, strikeDuration, strikeTiming, strikerPose, struckSitting,
} from "./motion.ts";
import { type NavGrid, along, findPath, heightAt, isFree, pathLength, snapFree } from "./navigation.ts";
import { type ActionKind, type Figure, OBS_WINDOW_S, grounded, lieWithHead, lyingIn, place, walkSeconds } from "./people.ts";
import { clockAt, type Vec3 } from "./units.ts";

type SegKind = "stand" | "sit" | "walk" | "lie" | ActionKind;

export interface Segment {
  from: number;
  to: number;
  kind: SegKind;
  pos: Vec3;
  heading: number;
  /** Путь для ходьбы, волочения и скатывания. */
  path?: Vec3[];
  pitch?: number;
  /** Скатывается или его тащат: поворот и наклон тела в конце пути. */
  headingTo?: number;
  pitchTo?: number;
  lean?: number;
  prone?: boolean;
  /** Падение: механизм, фазы и поза в конце (из физики). */
  fall?: FallSpec;
  /** Удар: замах и моменты попадания. */
  strike?: StrikeTiming;
  /** Сидит, его бьют: как валится после последнего удара (из физики). */
  slump?: { durationS: number; curve?: number[]; end: number };
  /** Высота сиденья, мм (стаскивают со стула). */
  seatY?: number;
  /** Волочение: сколько рывков. */
  pulls?: number;
  /** Бьёт лежащего: наклоняется к полу. */
  low?: boolean;
  /** Стаскивают со стула: в какую сторону (+1 — вправо по оси x сидящего, −1 — влево). */
  side?: 1 | -1;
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

/** Предмет, который участвует в событии версии: стремянка стоит, потом опрокидывается. */
export interface Prop {
  kind: "ladder";
  /** Где стоит (середина основания) и куда обращена (откуда на неё встают — с обратной стороны). */
  base: Vec3;
  heading: number;
  heightMm: number;
  /** Куда опрокидывается относительно heading: 0 — вперёд, ±π/2 — вбок. */
  tipYaw: number;
  /** Появляется, начинает падать, лежит, исчезает (дальше видна сама улика). */
  from: number;
  tipFrom: number;
  tipTo: number;
  to: number;
}

export interface Reenactment {
  hypothesisId: string;
  /** Момент удара головой (или последнего удара по голове) и где голова в этот момент. */
  impactT: number;
  head: Vec3;
  kind: "fall" | "push" | "strike";
  mechanism: string;
  plan: EventPlan;
  actors: Actor[];
  props: Prop[];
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

/** Сколько лежит или сидит без движения, прежде чем его начинают тащить, с. */
const STILL_S = 4;
const FALLS = new Set(["trip", "slip", "misstep", "fall_from_height", "push", "collapse"]);
const STRIKE_AT: Record<string, string> = { sitting: "strike_sitting", standing: "strike_standing", lying: "strike_lying" };
const SCENE_PHASES: Record<string, EventPlan["phases"]> = {
  strike_standing: [
    { kind: "buckle", label: "колени подламываются", durationS: 0.286 },
    { kind: "topple", label: "валится вперёд", durationS: 0.668 },
  ],
  strike_sitting: [{ kind: "slump", label: "оседает", durationS: 0.5 }],
};

const shortName = (label: string) => label.split(",")[0].trim();
const dir = (h: number): [number, number] => [Math.sin(h), Math.cos(h)];
const along2 = (p: Vec3, u: [number, number], mm: number): Vec3 => [p[0] + u[0] * mm, p[1], p[2] + u[1] * mm];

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
const onFloor = (g: NavGrid, p: readonly number[]): Vec3 => [p[0], heightAt(g, p[0], p[2]), p[2]];
/** Свободная точка у p: сама p на полу, если там свободно, иначе ближайшая свободная. */
const freeAt = (g: NavGrid, p: readonly number[]): Vec3 => (isFree(g, p[0], p[2]) ? onFloor(g, p) : snapFree(g, p, heightAt(g, p[0], p[2])));

/** Лежит: таз на полу, куда обращена голова, наклон тела. */
interface Rest {
  positionMm: Vec3;
  heading: number;
  pitch: number;
}

/** Поза лёжа в конце падения — в системе стойки (stance, facing): вперёд — ничком, назад — на спине. */
function endPose(rest: Rest, stance: Vec3, facing: number, backward: boolean): BodyPose {
  const p = backward ? lieBackPose(rest.pitch) : liePose(rest.pitch, true);
  return { ...p, root: add(ry(-facing, sub(rest.positionMm, stance)), p.root) };
}

const headOfRest = (r: Rest): Vec3 => along2(r.positionMm, dir(r.heading), LIE_HEAD);
const floorOf = (g: NavGrid) => (x: number, z: number) => heightAt(g, x, z);

export function reenact(c: Case, g: NavGrid, h: Hypothesis, origins: Record<string, Vec3> = {}, plan: EventPlan | null = null): Reenactment | null {
  const victimId = victimOf(c);
  const victim = c.objects.find((o) => o.id === victimId);
  const said = h.predictions.find((p) => p.expect && p.claim.kind === "blood_origin");
  const claim = said?.claim.kind === "blood_origin" ? said.claim : null;
  // Место удара — из плана сервера: версия его называет или, если молчит (так часто отвечает ИИ), — по расчёту брызг.
  const impPlace = plan?.impactPlaceId ?? claim?.placeId ?? null;
  if (!plan?.mechanism || !victim || !impPlace) return null;
  // Удар: поза — по высоте головы из плана (сидя, стоя, лёжа). Если механизм версии с ней не сходится (сервер отмечает
  // это проверкой «Высота головы при ударе»; так бывает у версий ИИ), сцена бьёт в той позе, где голова и была,
  // а не сажает человека на пол с руками под полом.
  let mech = plan.mechanism.startsWith("strike") && plan.posture ? STRIKE_AT[plan.posture] ?? plan.mechanism : plan.mechanism;
  // сидеть можно только на стуле: без стула рядом голова на такой высоте — у стоящего на коленях или лежащего
  if (mech === "strike_sitting" && plan.headMm?.length === 3 && !chairNear(c, plan.headMm)) {
    mech = plan.headMm[1] - heightAt(g, plan.headMm[0], plan.headMm[2]) < 900 ? "strike_lying" : "strike_standing";
  }
  // фазы плана — для механизма сервера; у другой позы удара свои фазы (длительности — как у расчёта сервера по умолчанию)
  if (mech !== plan.mechanism) plan = { ...plan, mechanism: mech as EventPlan["mechanism"], phases: SCENE_PHASES[mech] ?? [], curves: {}, params: {} };
  const named = claim?.placeId === impPlace;
  const imp = {
    patternId: claim?.patternId ?? c.patterns.find((p) => p.kind === "impact")?.id ?? "",
    heightMm: named ? claim.heightMm : null,
  };
  const anchor = placeCenter(c, impPlace);
  if (!anchor) return null;
  const planY = plan.headMm && plan.headMm.length === 3 ? plan.headMm[1] : null;
  const band = (imp.heightMm ?? (planY !== null ? [planY - 100, planY + 100] : [1000, 1600])) as [number, number];

  // Голова в момент удара: из плана (сервер берёт точку расчёта брызг, если она в зоне версии и на её высоте);
  // без плана с головой — расчёт эксперта в интерфейсе, иначе середина зоны и высоты
  const computed = origins[imp.patternId];
  const computedFits = !!computed && inRect(c, impPlace, computed) && computed[1] >= band[0] - 150 && computed[1] <= band[1] + 150;
  const planned = plan.headMm && plan.headMm.length === 3 ? ([...plan.headMm] as Vec3) : null;
  const head: Vec3 = planned ?? (computedFits ? [...computed] : [anchor[0], (band[0] + band[1]) / 2, anchor[2]]);
  const fits = planned ? !!plan.headFromEvidence : computedFits;
  // где лежит найденный: голова — в той же точке, что и у плана
  const known: Record<string, Vec3> = fits ? { ...origins, [imp.patternId]: head } : origins;
  const floorAtHead = heightAt(g, head[0], head[2]);

  // Второй человек
  const presence = h.predictions
    .filter((p) => p.expect && (p.claim.kind === "at" || p.claim.kind === "sometime" || p.claim.kind === "throughout"))
    .map((p) => p.claim as Extract<typeof p.claim, { objectId: string }>)
    .filter((cl) => cl.objectId !== victim.id && c.objects.find((o) => o.id === cl.objectId)?.kind === "person");
  const atImpact = presence.find((cl) => cl.placeId === impPlace);
  const attackerClaim = atImpact ?? presence[0] ?? null;
  const viaOpening = plan.viaOpeningId ?? null;
  // удар — всегда чья-то рука: если версия не называет, чья, бьёт «неизвестный» (входит через дверь или проём)
  const hasAttacker = !!attackerClaim || !!viaOpening || mech.startsWith("strike");
  const attackerObj = attackerClaim ? c.objects.find((o) => o.id === attackerClaim.objectId) : null;
  const weapon = !!plan.weaponId;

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
  const start: Vec3 = lastUpPos ? place(c, g, lastUpPos, "standing").positionMm : snapFree(g, anchor, anchor[1]);
  let L = lastUp ? (lastUp.t as number) + OBS_WINDOW_S : 0;
  const attackerFrom = attackerClaim && attackerClaim.kind !== "at" ? attackerClaim.from : null;
  if (attackerFrom !== null && !atImpact) L = Math.max(L, attackerFrom);
  const U = firstLying ? (firstLying.t as number) - OBS_WINDOW_S : (c.durationS ?? L + 600);
  const foundHere = !!firstLying && firstLying.placeId === impPlace;
  const timed = atImpact ? (atImpact.kind === "at" ? atImpact.t : atImpact.from) : null;

  const victimSegs: Segment[] = [];
  const attackerSegs: Segment[] = [];
  const props: Prop[] = [];
  const trail: { at: Vec3; t: number }[] = [];
  const vName = shortName(victim.label);
  const aName = attackerObj ? shortName(attackerObj.label) : "неизвестный";
  const entry = entryPoint(c, g, viaOpening);
  const P = (k: string, v: number) => plan.params?.[k] ?? v;
  let kind: Reenactment["kind"];
  let T: number;
  let rest: Rest;
  let prone = false;
  let pool: Vec3;
  let poolStart: number;
  /** Линия действия (куда падает или куда бьют): камера встаёт сбоку от неё. */
  let axis = 0;

  if (FALLS.has(mech)) {
    // ---------- падение: голова касается пола или ступени в точке удара в момент T (конец последней фазы) ----------
    kind = mech === "push" ? "push" : "fall";
    const backward = mech === "fall_from_height" || !!plan.backward;
    const approach = route(g, start, snapFree(g, head, floorAtHead));
    const d = travelDir(approach);
    // где лежит в момент удара: как нашли, если нашли там же; толкнули — вперёд по ходу движения; иначе где есть место
    rest = (foundHere ? lyingIn(c, g, impPlace, known) : null) ?? (kind === "push" && d ? lieAlong(g, head, d) : null) ?? lieWithHead(g, head);
    if (kind === "push" && !foundHere && d) rest = lieAlong(g, head, d) ?? rest;
    const u = dir(rest.heading); // от таза к голове
    // тазобедренный сустав лежащего — на LIE_HIP ближе к голове, чем середина тела
    const hip = along2(rest.positionMm, u, LIE_HIP);
    // где стояли ступни перед падением и куда смотрел (в системе стойки поза падения из motion.ts)
    let stance: Vec3;
    let facing: number;
    if (mech === "fall_from_height") {
      // стоял на ступеньке лицом от того места, куда упал: таз приземляется в hipLandMm за основанием стремянки
      stance = along2(hip, u, -P("hipLandMm", 660));
      facing = rest.heading + Math.PI;
    } else if (backward) {
      // поскользнулся или оступился назад: таз садится за пятками; на ступенях потом съезжает вниз на slideMm
      const slide = mech === "misstep" ? P("slideMm", 1200) : 0;
      stance = along2(hip, u, slide - P("seatMm", 200));
      facing = rest.heading + Math.PI;
    } else if (mech === "push") {
      // толчок, шаг вперёд, опрокидывается вокруг шагнувшей ступни: таз ложится в ~900 мм за ней
      stance = along2(hip, u, -(900 + P("stepMm", 600)));
      facing = rest.heading;
    } else {
      // споткнулся или промахнулся мимо ступени — вокруг ступни; потерял сознание — сначала на колени
      stance = along2(hip, u, mech === "collapse" ? -450 : -900);
      facing = rest.heading;
    }
    stance = freeAt(g, stance);
    prone = !backward;
    const f = dir(facing);
    const seatW = along2(stance, f, mech === "fall_from_height" ? -P("hipLandMm", 660) : -P("seatMm", 200));
    const stepW = along2(stance, f, P("stepMm", 600));
    const spec: FallSpec = {
      mechanism: mech,
      plan,
      phases: phaseTimes(plan),
      end: onGround(endPose(rest, stance, facing, backward), stance, facing, floorOf(g)),
      support: mech === "fall_from_height" ? (plan.supportMm ?? 600) : 0,
      seatY: heightAt(g, seatW[0], seatW[2]) + LIE_Y - stance[1],
      stepY: heightAt(g, stepW[0], stepW[2]) - stance[1],
    };
    const fallS = fallDuration(plan);
    axis = facing;
    // споткнулся, поскользнулся, оступился — на ходу: последний отрезок пути идёт по направлению падения, и падение
    // начинается прямо из шага. Толкнули, потерял сознание, полез на стремянку — сначала остановился
    const onTheMove = mech === "trip" || mech === "slip" || mech === "misstep";
    const pre = freeAt(g, along2(stance, f, -700));
    const walk = onTheMove && Math.hypot(pre[0] - start[0], pre[2] - start[2]) > 300 ? [...route(g, start, pre), stance] : route(g, start, stance);
    const walkS = pathLength(walk) > 200 ? walkSeconds(g, walk) : 0;
    T = timed ?? Math.min(Math.max(L + walkS + fallS + 3, L), Math.max(L, U - 30));
    const fallStart = T - fallS;
    const walkEnd = fallStart - (onTheMove && walkS ? 0 : kind === "push" ? 0.9 : 0.4);
    const walkStart = walkEnd - walkS;
    const firstHeading = walk.length > 1 ? Math.atan2(walk[1][0] - walk[0][0], walk[1][2] - walk[0][2]) : facing;
    victimSegs.push({ from: -Infinity, to: walkStart, kind: "stand", pos: start, heading: firstHeading, note: "до события" });
    if (walkS) victimSegs.push({ from: walkStart, to: walkEnd, kind: "walk", pos: start, heading: 0, path: walk, note: mech === "misstep" || mech === "push" ? "спускается" : "идёт" });
    if (walkEnd < fallStart) victimSegs.push({ from: walkEnd, to: fallStart, kind: "stand", pos: stance, heading: facing, note: kind === "push" ? "его толкают в спину" : "стоит" });
    victimSegs.push({ from: fallStart, to: T, kind: "fall", pos: stance, heading: facing, fall: spec, note: plan.mechanismLabel });
    if (mech === "fall_from_height") {
      // стремянка стоит, где стояли ступни; когда он теряет равновесие, его толчок ногами опрокидывает её вперёд
      // (или вбок, если впереди стена или мебель)
      const lose = spec.phases.find((p) => p.kind === "lose_balance");
      const tipFrom = fallStart + (lose?.from ?? 0) + 0.15;
      const tipYaw = [0, Math.PI / 2, -Math.PI / 2].find((y) => {
        const t = along2(stance, dir(facing + y), 900);
        return isFree(g, t[0], t[2]);
      }) ?? 0;
      props.push({ kind: "ladder", base: stance, heading: facing, heightMm: spec.support / 0.75, tipYaw, from: walkStart - 5, tipFrom, tipTo: tipFrom + 0.8, to: T + 4 });
    }
    pool = head;
    poolStart = T;
    // после удара тело скатывается туда, где его нашли (нашли ниже, в другой зоне, а капель от волочения версия не называет)
    if (firstLying && !foundHere && !dragTo) {
      const found = lyingIn(c, g, firstLying.placeId, known);
      if (found && found.positionMm[1] < rest.positionMm[1] - 300) {
        const path = route(g, rest.positionMm, found.positionMm);
        const slideS = Math.max(0.8, plan.slideS ?? pathLength(path) / 1400);
        victimSegs.push({ from: T, to: T + 0.3, kind: "lie", pos: rest.positionMm, heading: rest.heading, pitch: rest.pitch, prone, note: "ударяется головой" });
        victimSegs.push({ from: T + 0.3, to: T + 0.3 + slideS, kind: "slide", pos: rest.positionMm, heading: rest.heading, path, pitch: rest.pitch, headingTo: found.heading, pitchTo: found.pitch, prone, note: "скатывается вниз" });
        trail.push(...dropsAlong(path, T + 0.3, T + 0.3 + slideS));
        pool = headOfRest(found);
        poolStart = T + 0.3 + slideS;
        rest = found;
      }
    }
    victimSegs.push({ from: poolStart, to: Infinity, kind: "lie", pos: rest.positionMm, heading: rest.heading, pitch: rest.pitch, prone, note: "лежит" });
    if (hasAttacker) {
      // второй человек сзади на длине рук; толкает в спину в начале падения
      const behind = freeAt(g, along2(stance, f, -600));
      const aStart = attackerStart(c, g, attackerObj?.id ?? null, attackerClaim, entry, fallStart);
      const aWalk = route(g, aStart, behind);
      const aWalkS = pathLength(aWalk) > 200 ? walkSeconds(g, aWalk) : 0;
      const pushStart = fallStart - 0.15;
      if (aWalkS) attackerSegs.push({ from: pushStart - aWalkS - 1, to: pushStart - 1, kind: "walk", pos: aStart, heading: 0, path: aWalk, note: "подходит сзади" });
      attackerSegs.push({ from: aWalkS ? pushStart - 1 : -Infinity, to: pushStart, kind: "stand", pos: behind, heading: facing, note: "сзади" });
      attackerSegs.push({ from: pushStart, to: fallStart + 0.5, kind: "push", pos: behind, heading: facing, note: "толкает" });
      attackerSegs.push({ from: fallStart + 0.5, to: T + 6, kind: "stand", pos: behind, heading: facing, note: "стоит" });
      const out = route(g, behind, aStart);
      if (pathLength(out) > 200) attackerSegs.push({ from: T + 6, to: T + 6 + walkSeconds(g, out), kind: "walk", pos: behind, heading: 0, path: out, note: "уходит" });
    }
  } else {
    // ---------- удар по голове: сидя, стоя или лёжа. Ударов два (брызги от удара — по уже пролитой крови) ----------
    kind = "strike";
    const sitting = mech === "strike_sitting";
    const lying = mech === "strike_lying";
    const chair = sitting ? chairNear(c, head) : null;
    let pos: Vec3;
    let heading: number;
    let lean = 0;
    let standRest: Rest | null = null;
    if (sitting) {
      // таз на сиденье, корпус наклонён так, чтобы голова оказалась в точке удара (сустав на 70 мм выше сиденья, до головы 750 мм)
      const seatY = chair ? Math.min(480, chair.maxMm[1] * 0.5) : floorAtHead;
      const cx = chair ? (chair.minMm[0] + chair.maxMm[0]) / 2 : head[0];
      const cz = chair ? (chair.minMm[2] + chair.maxMm[2]) / 2 : head[2];
      const flat = Math.hypot(head[0] - cx, head[2] - cz);
      heading = flat > 50 ? Math.atan2(head[0] - cx, head[2] - cz) : place(c, g, head, "sitting").heading;
      const torso = 750;
      lean = Math.acos(Math.min(1, Math.max(0.35, (head[1] - seatY - 70) / torso)));
      const reach = Math.sin(lean) * torso;
      pos = [head[0] - Math.sin(heading) * reach, seatY, head[2] - Math.cos(heading) * reach];
    } else if (lying) {
      const r = (foundHere ? lyingIn(c, g, impPlace, known) : null) ?? lieWithHead(g, head);
      pos = r.positionMm;
      heading = r.heading;
    } else {
      pos = snapFree(g, [head[0], floorAtHead, head[2]], floorAtHead);
      heading = place(c, g, pos, "standing").heading;
      // стоя после удара валится вперёд: нужен простор на длину тела — поворачиваем к ближайшей свободной стороне
      const ahead = (plan.reachMm ?? 1200) + 150;
      const turn = [0, 0.5, -0.5, 1, -1, 1.6, -1.6, 2.2, -2.2, Math.PI].find((dh) => {
        const d = dir(heading + dh);
        return !!lieAlong(g, [pos[0] + d[0] * ahead, floorAtHead, pos[2] + d[1] * ahead], d);
      });
      heading += turn ?? 0;
      // где ляжет — заранее, и стоит он так, чтобы упасть туда без разворота (как «потерял сознание» у падений)
      const d = dir(heading);
      const hp: Vec3 = [pos[0] + d[0] * ahead, floorAtHead, pos[2] + d[1] * ahead];
      standRest = lieAlong(g, hp, d) ?? lieWithHead(g, snapFree(g, hp, floorAtHead));
      const u = dir(standRest.heading);
      pos = freeAt(g, along2(along2(standRest.positionMm, u, LIE_HIP), u, -450));
      heading = standRest.heading;
    }
    const toStart = route(g, start, sitting ? snapFree(g, pos, floorAtHead) : pos);
    const walkS = pathLength(toStart) > 300 ? walkSeconds(g, toStart) : 0;
    const f = dir(heading);
    axis = heading;
    // нападающий — сзади и чуть сбоку, на длине руки с предметом; лежащего бьёт сбоку от головы
    const side: [number, number] = [f[1], -f[0]];
    const strikeAt = lying
      ? snapFree(g, [head[0] + side[0] * 650, floorAtHead, head[2] + side[1] * 650], floorAtHead)
      : snapFree(g, [pos[0] - f[0] * 450 + side[0] * 300, floorAtHead, pos[2] - f[1] * 450 + side[1] * 300], floorAtHead);
    const strikeHeading = Math.atan2(head[0] - strikeAt[0], head[2] - strikeAt[2]);
    const aStart = attackerStart(c, g, attackerObj?.id ?? null, attackerClaim, entry, L);
    const aWalk = route(g, aStart, strikeAt);
    const aWalkS = walkSeconds(g, aWalk);
    const st = strikeTiming(plan);
    const lastHit = st.contacts[st.contacts.length - 1];
    const strikeS = strikeDuration(st);
    T = timed ?? Math.min(Math.max(L + Math.max(walkS, aWalkS) + 8, L), Math.max(L, U - 60));
    const strikeStart = T - lastHit;
    const settle = T - Math.max(walkS, aWalkS) - 6;
    if (walkS) {
      victimSegs.push({ from: -Infinity, to: settle - walkS, kind: "stand", pos: start, heading: 0, note: "до события" });
      victimSegs.push({ from: settle - walkS, to: settle, kind: "walk", pos: start, heading: 0, path: toStart, note: "идёт" });
    }
    const before: SegKind = sitting ? "sit" : lying ? "lie" : "stand";
    victimSegs.push({ from: walkS ? settle : -Infinity, to: strikeStart, kind: before, pos, heading, lean, note: sitting ? "сидит, наклонившись к столу" : lying ? "лежит" : "стоит" });
    attackerSegs.push({ from: strikeStart - aWalkS - 2, to: strikeStart - 2, kind: "walk", pos: aStart, heading: 0, path: aWalk, note: lying ? "подходит" : "подходит сзади" });
    attackerSegs.push({ from: strikeStart - 2, to: strikeStart, kind: "stand", pos: strikeAt, heading: strikeHeading, note: lying ? "рядом" : "сзади" });
    attackerSegs.push({ from: strikeStart, to: strikeStart + strikeS, kind: "strike", pos: strikeAt, heading: strikeHeading, strike: st, low: lying, note: weapon ? "бьёт предметом" : "бьёт" });

    // пострадавший: сидя — первый удар оглушает, после последнего валится на стол; стоя — колени подламываются, падает
    let down: number;
    if (sitting) {
      const ph = plan.phases.find((p) => p.kind === "slump");
      const slump = { durationS: ph?.durationS ?? 0.3, curve: plan.curves?.slump, end: deskLean(pos[1], lean, P("slumpEndRad", 1.2), P("deskTopMm", 0)) };
      down = T + slump.durationS + 0.6;
      victimSegs.push({ from: strikeStart, to: down, kind: "struck", pos, heading, lean, strike: st, slump, note: "его бьют" });
      rest = { positionMm: pos, heading, pitch: 0 };
      victimSegs.push({ from: down, to: Infinity, kind: "sit", pos, heading, lean: slump.end, note: "без сознания" });
      pool = head;
    } else if (lying) {
      down = T;
      rest = { positionMm: pos, heading, pitch: 0 };
      victimSegs.push({ from: strikeStart, to: Infinity, kind: "lie", pos, heading, note: "его бьют" });
      pool = head;
    } else {
      // голова — на длине тела вперёд (удар сзади), колени подламываются, валится вперёд: куда — выбрано выше
      rest = standRest ?? lieWithHead(g, snapFree(g, along2(pos, f, (plan.reachMm ?? 1200) + 150), floorAtHead));
      const spec: FallSpec = { mechanism: "collapse", plan, phases: phaseTimes(plan), end: onGround(endPose(rest, pos, heading, false), pos, heading, floorOf(g)), support: 0, seatY: LIE_Y };
      victimSegs.push({ from: strikeStart, to: T, kind: "stand", pos, heading, note: "его бьют" });
      down = T + fallDuration(plan);
      victimSegs.push({ from: T, to: down, kind: "fall", pos, heading, fall: spec, note: "падает без сознания" });
      victimSegs.push({ from: down, to: Infinity, kind: "lie", pos: rest.positionMm, heading: rest.heading, pitch: rest.pitch, prone: true, note: "лежит" });
      prone = true;
      pool = headOfRest(rest);
    }
    poolStart = down;

    if (dragTo) {
      // конец пути — там, где его нашли (та же поза, что у наблюдения), иначе в зоне, куда ведут капли
      const end = (firstLying ? lyingIn(c, g, firstLying.placeId, known) : null) ?? lyingIn(c, g, dragTo, known) ?? lieWithHead(g, snapFree(g, pos, floorAtHead));
      const endHead = headOfRest(end);
      const t0 = down + STILL_S;
      let dragFrom: Vec3;
      let dragStart = t0;
      const idle = victimSegs.find((s) => s.from === down && s.to === Infinity);
      if (idle) idle.to = t0;
      attackerSegs.push({ from: strikeStart + strikeS, to: t0 - 2, kind: "stand", pos: strikeAt, heading: strikeHeading, note: "стоит" });
      let startHeading = rest.heading;
      if (sitting) {
        // стаскивает со стула вбок за плечи (спинка стула остаётся сзади): в ту сторону, где есть место
        // и куда потом тащить; тело ложится на спину головой к нему
        const seat = onFloor(g, pos);
        const toEnd = sub(end.positionMm, seat);
        const sides = ([1, -1] as const)
          .map((sd) => ({ sd, h: heading + (sd * Math.PI) / 2 }))
          .filter(({ h }) => [600, 1150, 1750].every((mm) => { const q = along2(seat, dir(h), mm); return isFree(g, q[0], q[2]); }))
          .sort((a, b) => (dir(b.h)[0] * toEnd[0] + dir(b.h)[1] * toEnd[2]) - (dir(a.h)[0] * toEnd[0] + dir(a.h)[1] * toEnd[2]));
        const { sd, h: sideH } = sides[0] ?? { sd: 1 as const, h: heading + Math.PI / 2 };
        dragFrom = freeAt(g, along2(seat, dir(sideH), 600));
        const sideSpot = shift(g, seat, sideH, 1150);
        attackerSegs.push({ from: t0 - 2, to: t0, kind: "walk", pos: strikeAt, heading: 0, path: route(g, strikeAt, sideSpot), note: "подходит сбоку" });
        attackerSegs.push({ from: t0, to: t0 + 1.2, kind: "drag", pos: seat, heading: sideH, path: [seat, dragFrom], pulls: 1, note: "стаскивает со стула" });
        victimSegs.push({ from: t0, to: t0 + 1.2, kind: "pulled", pos, heading, lean: slumpEnd(victimSegs), seatY: pos[1] - heightAt(g, pos[0], pos[2]), side: sd, note: "его стаскивают со стула" });
        dragStart = t0 + 1.2;
        startHeading = sideH;
      } else {
        dragFrom = rest.positionMm;
        attackerSegs.push({ from: t0 - 2, to: t0, kind: "walk", pos: strikeAt, heading: 0, path: [strikeAt, freeAt(g, along2(headOfRest(rest), dir(rest.heading), 300))], note: "подходит к голове" });
      }
      const path = [dragFrom, ...route(g, freeAt(g, dragFrom), end.positionMm)];
      const dragS = Math.max(3, plan.dragS ?? pathLength(path) / 550);
      const pulls = Math.max(1, plan.dragPulls ?? Math.ceil(pathLength(path) / 700));
      victimSegs.push({ from: dragStart, to: dragStart + dragS, kind: "dragged", pos: dragFrom, heading: startHeading, path, pulls, headingTo: end.heading, pitchTo: end.pitch, note: "его тащат" });
      attackerSegs.push({ from: dragStart, to: dragStart + dragS, kind: "drag", pos: dragFrom, heading: startHeading, path: path.map((p) => [...p] as Vec3), pulls, headingTo: end.heading, note: "тащит" });
      const leaveFrom = freeAt(g, along2(endHead, dir(end.heading), 300));
      const out = route(g, leaveFrom, entry);
      attackerSegs.push({ from: dragStart + dragS, to: dragStart + dragS + 2, kind: "stand", pos: leaveFrom, heading: end.heading + Math.PI, note: "стоит" });
      attackerSegs.push({ from: dragStart + dragS + 2, to: dragStart + dragS + 2 + walkSeconds(g, out), kind: "walk", pos: leaveFrom, heading: 0, path: out, note: "уходит" });
      trail.push(...dropsAlong(path, dragStart, dragStart + dragS));
      rest = end;
      prone = false;
      pool = endHead;
      poolStart = dragStart + dragS;
      victimSegs.push({ from: poolStart, to: Infinity, kind: "lie", pos: end.positionMm, heading: end.heading, pitch: end.pitch, note: "лежит" });
    } else {
      const out = route(g, strikeAt, entry);
      attackerSegs.push({ from: strikeStart + strikeS, to: T + 5, kind: "stand", pos: strikeAt, heading: strikeHeading, note: "стоит" });
      attackerSegs.push({ from: T + 5, to: T + 5 + walkSeconds(g, out), kind: "walk", pos: strikeAt, heading: 0, path: out, note: "уходит" });
    }
  }

  const actors: Actor[] = [{ key: `v-${h.id}`, objectId: victim.id, name: vName, role: "victim", weapon: false, segments: victimSegs }];
  if (hasAttacker) actors.push({ key: `a-${h.id}`, objectId: attackerObj?.id ?? null, name: aName, role: "attacker", weapon: kind === "strike" && weapon, segments: attackerSegs });

  const still = new Set<SegKind>(["stand", "sit", "lie"]);
  const raw = actors.flatMap((a) => a.segments.filter((s) => !still.has(s.kind) && s.kind !== "walk" && Number.isFinite(s.from) && Number.isFinite(s.to)).map((s) => [s.from - 1.5, s.to + 1.5] as [number, number]));
  raw.sort((a, b) => a[0] - b[0]);
  const spans: [number, number][] = [];
  for (const r of raw) {
    const last = spans[spans.length - 1];
    if (last && r[0] <= last[1] + 3) last[1] = Math.max(last[1], r[1]);
    else spans.push([...r]);
  }
  // момент удара плеер проходит в реальном времени, даже если на сцене больше ничего не движется
  if (!spans.length) spans.push([T - 3, T + 3]);
  const clock = clockAt(c.startClock, T);
  const what = kind === "push" ? `толчок (${aName})` : kind === "strike" ? `удар${weapon ? " предметом" : ""} (${aName}), ударов: ${plan.blows ?? 2}` : plan.mechanismLabel;
  const places = [head, pool, ...actors.flatMap((a) => a.segments.filter((s) => Number.isFinite(s.from) && s.kind !== "walk").map((s) => s.pos))];
  return {
    hypothesisId: h.id,
    impactT: T,
    head,
    kind,
    mechanism: mech,
    plan,
    actors,
    props,
    spans,
    pool: { at: pool, from: poolStart },
    trail,
    summary: `${what} около ${clock}${fits ? ", голова — в точке из расчёта брызг" : ""}`,
    view: viewOf(c, places, axis),
  };
}

/** До какого наклона валится сидящий: сервер даёт угол, при котором голова ложится на столешницу, по своей модели
 * корпуса; здесь тот же угол уточняется по скелету сцены, чтобы голова легла на стол, а не ушла в него. */
function deskLean(seatY: number, lean0: number, end: number, deskTop: number): number {
  if (deskTop <= 0) return end;
  for (let l = lean0; l < end; l += 0.005) {
    const head = bodyPoints(slumped(l)).find((b) => b.name === "head")!;
    if (seatY + head.p[1] - HEAD_R < deskTop) return Math.max(lean0, l - 0.005);
  }
  return end;
}

/** Наклон, с которым остался сидеть после ударов (конец оседания). */
function slumpEnd(segs: Segment[]): number {
  return segs.find((s) => s.kind === "struck")?.slump?.end ?? 1.2;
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
function lieAlong(g: NavGrid, head: Vec3, d: [number, number]): Rest | null {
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

/** Капли по пути тела: голова на 850 мм впереди таза, капли — под ней, по ходу движения. */
function dropsAlong(path: Vec3[], t0: number, t1: number): { at: Vec3; t: number }[] {
  const out: { at: Vec3; t: number }[] = [];
  const total = pathLength(path);
  for (let d = 250; d < total; d += 280) {
    let left = d;
    for (let i = 1; i < path.length; i++) {
      const seg = Math.hypot(path[i][0] - path[i - 1][0], path[i][2] - path[i - 1][2]);
      if (left <= seg) {
        const k = seg ? left / seg : 0;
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

/** Поворот от a к b по короткой дуге. */
const turn = (a: number, b: number, k: number) => {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * k;
};

/** Точка в mm по направлению heading от p; если там мебель или стена — ближайшая свободная. */
/** Наибольший уклон опоры для лежащего тела (подъём на мм пути): круче обычной лестницы (150/300). */
const NOSING_SLOPE = 0.6;

/** Опора для тела, лежащего вдоль направления heading: огибающая рёбер ступеней. Это пол, поднятый так,
 * чтобы его уклон вдоль тела не превышал NOSING_SLOPE: на лестнице — прямая по рёбрам ступеней, на ровном
 * полу — сам пол, ниже настоящего пола не бывает. real — доля настоящего пола (1 — только он). */
function nosingFloor(g: NavGrid, heading: number, real = 0): (x: number, z: number) => number {
  const ux = Math.sin(heading);
  const uz = Math.cos(heading);
  return (x, z) => {
    const h0 = heightAt(g, x, z);
    if (real >= 1) return h0;
    let h = h0;
    for (let d = -300; d <= 300; d += 50) if (d !== 0) h = Math.max(h, heightAt(g, x + d * ux, z + d * uz) - NOSING_SLOPE * Math.abs(d));
    return h + (h0 - h) * real;
  };
}

function shift(g: NavGrid, p: Vec3, heading: number, mm: number): Vec3 {
  return freeAt(g, [p[0] + Math.sin(heading) * mm, p[1], p[2] + Math.cos(heading) * mm]);
}

/** Фигуры реконструкции в момент t. null у t — показать кадр удара. */
export function reenactAt(r: Reenactment, g: NavGrid, t: number | null, hTitle: string): Figure[] {
  const at = t ?? r.impactT;
  const out: Figure[] = [];
  for (const a of r.actors) {
    const i = a.segments.findIndex((s) => s.from <= at && at < s.to);
    if (i < 0) continue;
    const seg = a.segments[i];
    let f = figureOf(r, g, a, seg, at, hTitle);
    // переход между отрезками, где человек стоит на том же месте (дошёл и остановился, толкнул, ударил, нагнулся):
    // разворачивается и меняет позу за BLEND_S, а не за один кадр
    // падение начинается из того, как он шёл или стоял: переход — за первую фазу, но не дольше 0,2 с
    const prev = a.segments[i - 1];
    const blend = seg.kind === "fall" ? Math.min(0.2, seg.fall!.phases[0]?.to ?? 0.2) : BLEND_S;
    if (prev && Number.isFinite(prev.to) && at - seg.from < blend) {
      const pf = figureOf(r, g, a, prev, seg.from - 1e-6, hTitle);
      // стык проверяем в начале отрезка: если он уже пошёл (тащит, шагает), переход не обрывается на середине
      const f0 = figureOf(r, g, a, seg, seg.from, hTitle);
      const w = smooth(0, blend, at - seg.from);
      const near = Math.hypot(pf.positionMm[0] - f0.positionMm[0], pf.positionMm[2] - f0.positionMm[2]) < 80;
      if (near && UPRIGHT.has(prev.kind) && (UPRIGHT.has(seg.kind) || seg.kind === "fall")) {
        f = { ...f, heading: turn(pf.heading, f.heading, w), body: lerpPose(pf.body ?? figurePose(pf), f.body ?? figurePose(f), w) };
      } else if (!OWN_SEAM.has(seg.kind) && !OWN_SEAM.has(prev.kind) && jump(pf, f0) > 60) {
        // любой другой стык с разрывом позы (лежал — потащили, ударил — пошёл прочь, шёл — поскользнулся;
        // так бывает у непривычных версий ИИ): тело переходит из позы в позу, а не прыгает за кадр
        f = {
          ...f,
          positionMm: [0, 1, 2].map((k) => pf.positionMm[k] + (f.positionMm[k] - pf.positionMm[k]) * w) as Vec3,
          heading: turn(pf.heading, f.heading, w),
          body: lerpPose(pf.body ?? figurePose(pf), f.body ?? figurePose(f), w),
        };
      }
    }
    out.push(f);
  }
  // все позы — на пол и ступени
  return out.map((f) => grounded(g, f));
}

/** Отрезки, у которых стык уже продуман в motion.ts (падение, волочение, скатывание, стаскивание со стула). */
const OWN_SEAM = new Set<SegKind>(["fall", "drag", "dragged", "slide", "pull", "pulled"] as SegKind[]);

/** Наибольший сдвиг точки тела между двумя фигурами, мм. */
function jump(a: Figure, b: Figure): number {
  const pa = bodyPoints(figurePose(a)).map((q) => toWorld(q.p, a.positionMm, a.heading));
  const pb = bodyPoints(figurePose(b)).map((q) => toWorld(q.p, b.positionMm, b.heading));
  return Math.max(...pa.map((p, i) => Math.hypot(p[0] - pb[i][0], p[1] - pb[i][1], p[2] - pb[i][2])));
}

/** Сколько длится переход между отрезками на одном месте, с. */
const BLEND_S = 0.35;
/** Отрезки, где человек на ногах: между ними поза меняется плавно. */
const UPRIGHT = new Set<SegKind>(["stand", "walk", "push", "strike", "drag"]);

/** Фигура одного участника в отрезке seg в момент at (без перехода от предыдущего отрезка). */
function figureOf(r: Reenactment, g: NavGrid, a: Actor, seg: Segment, at: number, hTitle: string): Figure {
  const floor = (x: number, z: number) => heightAt(g, x, z);
  const out: Figure[] = [];
  {
    const span = seg.to - seg.from;
    const k = Number.isFinite(seg.from) && Number.isFinite(seg.to) && span > 0 ? Math.min(1, Math.max(0, (at - seg.from) / span)) : 1;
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
      doing: seg.note,
      weapon: a.weapon,
    };
    const act = (kind: ActionKind) => ({ kind, k });
    switch (seg.kind) {
      case "walk": {
        const p = along(g, seg.path!, k);
        out.push({ ...base, positionMm: p.positionMm, heading: p.heading, walking: true, strideMm: p.distMm, route: seg.path });
        break;
      }
      case "drag": {
        // тащит за плечи, пятясь, рывками: стоит у головы, лицом к телу; перехватывается между рывками.
        // Наклоняется к телу в начале и выпрямляется в конце (если следующий отрезок — не волочение)
        const j = jerky(k, seg.pulls ?? 1);
        const len = pathLength(seg.path!);
        const p = along(g, seg.path!, j.k);
        // в начале разворачивается от того направления, откуда начал (seg.heading), к ходу пути
        // в конце поворачивается вместе с телом (оно ложится так, как его нашли) и остаётся у головы
        const h0 = len > 1 ? turn(seg.heading, p.heading, smooth(0, 0.15, k)) : seg.heading;
        const h = seg.headingTo === undefined ? h0 : turn(h0, seg.headingTo, smooth(0.85, 1, k));
        const at2 = shift(g, p.positionMm, h, 1150);
        const i = a.segments.indexOf(seg);
        const bend = (a.segments[i - 1]?.kind === "drag" ? 1 : smooth(seg.from, seg.from + 0.35, at)) * (a.segments[i + 1]?.kind === "drag" ? 1 : 1 - smooth(seg.to - 0.35, seg.to, at));
        const body = lerpPose(standPose(j.k * len, false), draggerPose(j.k * len, j.pulling), bend);
        out.push({
          ...base, positionMm: at2, heading: h + Math.PI, walking: true, strideMm: j.k * len,
          body: onGround(body, at2, h + Math.PI, floor), route: len > 300 ? seg.path : undefined, action: act("drag"),
        });
        break;
      }
      case "dragged": {
        const j = jerky(k, seg.pulls ?? 1);
        const p = along(g, seg.path!, j.k);
        // в начале тело разворачивается головой по ходу, в конце — как его нашли; на каждом рывке плечи приподнимаются
        const h0 = turn(seg.heading, p.heading, smooth(0, 0.15, k));
        const heading = seg.headingTo === undefined ? h0 : turn(h0, seg.headingTo, smooth(0.85, 1, k));
        const lift = j.pulling ? Math.sin(Math.PI * Math.min(1, ((k * (seg.pulls ?? 1)) % 1) / 0.75)) : 0;
        // в конце его отпускают: плечи опускаются, руки падают вдоль тела — так, как его нашли
        const body = lerpPose(draggedPose(lift), liePose(seg.pitchTo ?? 0, false), smooth(0.85, 1, k));
        out.push({ ...base, pose: "lying", positionMm: p.positionMm, heading, body: onGround(body, p.positionMm, heading, floor), route: seg.path, action: act("dragged") });
        break;
      }
      case "slide": {
        // скатывается по ступеням: быстро в начале, тормозит у площадки; подпрыгивает на рёбрах ступеней.
        // Лежащее тело длиннее ступени: оно опирается на рёбра нескольких ступеней сразу и едет по их огибающей,
        // а не проваливается на каждую ступень; к концу опора переходит на настоящий пол (там его нашли)
        const e = 1 - (1 - k) * (1 - k);
        const p = along(g, seg.path!, e);
        const w = smooth(0, 1, k);
        const heading = seg.headingTo === undefined ? seg.heading : turn(seg.heading, seg.headingTo, w);
        const pitch = (seg.pitch ?? 0) + ((seg.pitchTo ?? 0) - (seg.pitch ?? 0)) * w;
        const env = nosingFloor(g, heading, smooth(0.8, 1, k));
        const pos: Vec3 = [p.positionMm[0], env(p.positionMm[0], p.positionMm[2]), p.positionMm[2]];
        const body = liePose(pitch, !!seg.prone);
        body.root = [body.root[0], body.root[1] + 25 * Math.abs(Math.sin(e * 9 * Math.PI)) * (1 - k), body.root[2]];
        out.push({ ...base, pose: "lying", positionMm: pos, heading, pitch, prone: seg.prone, body: onGround(body, pos, heading, env, 1, false), route: seg.path, action: act("slide") });
        break;
      }
      case "fall": {
        const tau = at - seg.from;
        const spec = seg.fall!;
        const body = onGround(fallPose(spec, tau), seg.pos, seg.heading, floor, groundWeight(spec, tau));
        out.push({ ...base, pose: body.root[1] < 500 ? "lying" : "standing", body, action: act("fall") });
        break;
      }
      case "struck": {
        const body = struckSitting(seg.lean ?? 0, seg.strike!, at - seg.from, seg.slump!);
        out.push({ ...base, pose: "sitting", lean: body.j.lean, body, action: act("struck") });
        break;
      }
      case "pulled": {
        const body = pulledOffChair(k, seg.lean ?? 1.2, seg.seatY ?? 450, seg.side ?? 1);
        out.push({ ...base, pose: k > 0.6 ? "lying" : "sitting", body: onGround(body, seg.pos, seg.heading, floor, 1 - smooth(0.8, 1, k)), action: act("pulled") });
        break;
      }
      case "strike": {
        const body = onGround(strikerPose(seg.strike!, at - seg.from), seg.pos, seg.heading, floor, 0);
        if (seg.low) {
          // лежащего бьют сверху вниз: наклон к полу, колени согнуты
          body.root = [0, body.root[1] - 120, 0];
          body.j = { ...body.j, lean: body.j.lean + 0.55, hipL: body.j.hipL - 0.3, hipR: body.j.hipR - 0.5, kneeL: 0.5, kneeR: 0.6 };
        }
        out.push({ ...base, body, action: act("strike") });
        break;
      }
      case "push":
        out.push({ ...base, body: onGround(shovePose(k), seg.pos, seg.heading, floor, 0), action: act("push") });
        break;
      case "sit":
        // после ударов сидит обмякший, лбом на столе; до — как обычно сидят
        out.push({ ...base, pose: "sitting", lean: seg.lean ?? 0, body: (seg.lean ?? 0) > 1 ? slumped(seg.lean ?? 0) : undefined });
        break;
      case "lie":
        out.push({ ...base, pose: "lying", pitch: seg.pitch, prone: seg.prone, body: onGround(liePose(seg.pitch ?? 0, !!seg.prone), seg.pos, seg.heading, floor) });
        break;
      default:
        out.push(base);
    }
  }
  return out[0];
}

/** Стремянки версии в момент t: угол наклона от вертикали (0 — стоит, π/2 — лежит). */
export function propsAt(r: Reenactment, t: number): { prop: Prop; angle: number }[] {
  return r.props
    .filter((p) => t >= p.from && t < p.to)
    .map((p) => {
      // опрокидывается под силой тяжести: угол растёт с ускорением
      const k = Math.min(1, Math.max(0, (t - p.tipFrom) / (p.tipTo - p.tipFrom)));
      return { prop: p, angle: (Math.PI / 2) * k * k };
    });
}
