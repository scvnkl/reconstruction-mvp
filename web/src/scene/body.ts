// Тело как цепочка суставов: тазобедренный сустав — корень, от него ноги и корпус, от корпуса руки и голова.
// Поза — где корень в системе фигуры, наклон всего тела и углы суставов. Размеры совпадают с фигурой Person.tsx.
// Прямая кинематика даёт точки тела: по ним тело ставится на пол и ступени и не проваливается в них.
//
// Система фигуры: начало — точка опоры (ступни, сиденье, середина тела на полу), x вправо, y вверх, z вперёд
// (лицо смотрит на +z), фигура повёрнута на heading вокруг вертикали. Знаки углов как в three.js:
// hip/arm минус — вперёд, knee/elbow плюс/минус — сгиб, lean плюс — корпус вперёд, pitch плюс — всё тело вперёд.

import type { Vec3 } from "./units.ts";

export interface Joints {
  hipL: number;
  hipR: number;
  kneeL: number;
  kneeR: number;
  armL: number;
  armR: number;
  elbowL: number;
  elbowR: number;
  spreadL: number;
  spreadR: number;
  /** Корпус относительно таза: плюс — вперёд. */
  lean: number;
  /** Голова: плюс — подбородок к груди. */
  neck: number;
}

export interface BodyPose {
  /** Тазобедренный сустав в системе фигуры, мм. */
  root: Vec3;
  /** Наклон всего тела: вперёд (плюс) вокруг x и вбок вокруг z. */
  pitch: number;
  roll: number;
  /** Поворот тела вокруг своей оси (лежит на спине — π). */
  twist: number;
  j: Joints;
}

export const HIP_Y = 900;
export const THIGH = 450;
export const SHIN = 420;
export const SOLE = 30;
export const HIP_X = 100;
export const SHOULDER: Vec3 = [235, 510, 0];
export const NECK_Y = 610;
/** Центр головы над основанием шеи и её радиус. */
export const HEAD: Vec3 = [0, 140, 8];
export const HEAD_R = 112;
export const UPPER_ARM = 300;
export const FOREARM = 285;
/** Лежит: сустав над полом на полтолщины тела. Точка опоры лежащего — середина тела: от неё до центра головы
 * 850 мм, сустав — на LIE_HIP ближе к голове (от сустава до центра головы 750 мм). */
export const LIE_Y = 110;
export const LIE_HEAD = 850;
export const LIE_HIP = LIE_HEAD - NECK_Y - HEAD[1];
/** Сидит: сустав на 70 мм выше сиденья. */
export const SEAT_HIP = 70;

export const NEUTRAL: Joints = {
  hipL: 0, hipR: 0, kneeL: 0, kneeR: 0, armL: 0, armR: 0, elbowL: -0.1, elbowR: -0.1,
  spreadL: -0.06, spreadR: 0.06, lean: 0, neck: 0,
};

// ---------------------------------------------------------------------------
// Повороты (как в three.js: Euler XYZ — сначала z, потом y, потом x)
// ---------------------------------------------------------------------------

export const rx = (a: number, v: Vec3): Vec3 => [v[0], v[1] * Math.cos(a) - v[2] * Math.sin(a), v[1] * Math.sin(a) + v[2] * Math.cos(a)];
export const ry = (a: number, v: Vec3): Vec3 => [v[0] * Math.cos(a) + v[2] * Math.sin(a), v[1], -v[0] * Math.sin(a) + v[2] * Math.cos(a)];
export const rz = (a: number, v: Vec3): Vec3 => [v[0] * Math.cos(a) - v[1] * Math.sin(a), v[0] * Math.sin(a) + v[1] * Math.cos(a), v[2]];
export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
export const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
export const lerp3 = (a: Vec3, b: Vec3, k: number): Vec3 => [lerp(a[0], b[0], k), lerp(a[1], b[1], k), lerp(a[2], b[2], k)];
export const clamp01 = (k: number) => Math.min(1, Math.max(0, k));
/** Плавный ход от 0 до 1 на отрезке [a, b]. */
export const smooth = (a: number, b: number, k: number) => {
  const x = clamp01((k - a) / (b - a || 1));
  return x * x * (3 - 2 * x);
};

export function lerpJoints(a: Joints, b: Joints, k: number): Joints {
  const out = { ...a };
  for (const key of Object.keys(a) as (keyof Joints)[]) out[key] = lerp(a[key], b[key], k);
  return out;
}

export function lerpPose(a: BodyPose, b: BodyPose, k: number): BodyPose {
  return {
    root: lerp3(a.root, b.root, k),
    pitch: lerp(a.pitch, b.pitch, k),
    roll: lerp(a.roll, b.roll, k),
    twist: lerp(a.twist, b.twist, k),
    j: lerpJoints(a.j, b.j, k),
  };
}

// ---------------------------------------------------------------------------
// Прямая кинематика
// ---------------------------------------------------------------------------

export interface BodyPoint {
  name: string;
  /** В системе фигуры, мм. */
  p: Vec3;
  /** Радиус части тела вокруг точки, мм: столько должно оставаться до пола. */
  r: number;
}

/** Голеностоп (плюс — носок вниз): у стоящего, идущего и падающего стопа остаётся параллельна полу
 * (в пределах подвижности сустава), у лежащего — расслаблена, носок оттянут. */
export function ankleOf(pose: BodyPose, hip: number, knee: number): number {
  const flat = Math.min(0.8, Math.max(-0.85, -(Math.cos(pose.twist) * pose.pitch + hip + knee)));
  return lerp(flat, 0.6, smooth(0.6, 1.1, Math.abs(pose.pitch)));
}

/** Точка тела в системе фигуры. */
function bodyToFigure(pose: BodyPose, p: Vec3): Vec3 {
  return add(pose.root, rx(pose.pitch, rz(pose.roll, ry(pose.twist, p))));
}

/** Ключевые точки тела в системе фигуры: ступни, колени, таз, грудь, голова, локти, кисти, конец предмета в правой руке. */
export function bodyPoints(pose: BodyPose, weaponMm = 0): BodyPoint[] {
  const j = pose.j;
  const out: BodyPoint[] = [];
  const leg = (side: "L" | "R", x: number, hip: number, knee: number) => {
    const h: Vec3 = [x, 0, 0];
    const kneeP = add(h, rx(hip, [0, -THIGH, 0]));
    const ankle = ankleOf(pose, hip, knee);
    const foot = (q: Vec3) => add(h, rx(hip, add([0, -THIGH, 0], rx(knee, add([0, -SHIN, 0], rx(ankle, q))))));
    out.push({ name: `knee${side}`, p: kneeP, r: 55 });
    out.push({ name: `toe${side}`, p: foot([0, -SOLE + 10, 170]), r: 12 });
    out.push({ name: `heel${side}`, p: foot([0, -SOLE + 10, -60]), r: 12 });
  };
  leg("L", -HIP_X, j.hipL, j.kneeL);
  leg("R", HIP_X, j.hipR, j.kneeR);
  const torso = (p: Vec3) => rx(j.lean, p);
  out.push({ name: "pelvis", p: torso([0, 50, 0]), r: 100 });
  out.push({ name: "chestLow", p: torso([0, 160, 0]), r: 110 });
  out.push({ name: "chestHigh", p: torso([0, 440, 0]), r: 112 });
  out.push({ name: "head", p: torso(add([0, NECK_Y, 0], rx(j.neck, HEAD))), r: HEAD_R });
  const arm = (side: "L" | "R", sx: number, swing: number, spread: number, elbow: number) => {
    const sh: Vec3 = [sx, SHOULDER[1], 0];
    const up = (q: Vec3) => torso(add(sh, rx(swing, rz(spread, q))));
    out.push({ name: `elbow${side}`, p: up([0, -UPPER_ARM, 0]), r: 45 });
    out.push({ name: `hand${side}`, p: up(add([0, -UPPER_ARM, 0], rx(elbow, [0, -FOREARM, 0]))), r: 40 });
    if (side === "R" && weaponMm > 0) out.push({ name: "weapon", p: up(add([0, -UPPER_ARM, 0], rx(elbow, [0, -FOREARM - weaponMm, 0]))), r: 12 });
  };
  arm("L", -SHOULDER[0], j.armL, j.spreadL, j.elbowL);
  arm("R", SHOULDER[0], j.armR, j.spreadR, j.elbowR);
  return out.map((b) => ({ ...b, p: bodyToFigure(pose, b.p) }));
}

/** Точка фигуры в мире. */
export function toWorld(p: Vec3, positionMm: Vec3, heading: number): Vec3 {
  return add(positionMm, ry(heading, p));
}

/** Из мира в систему фигуры. */
export function toFigure(w: Vec3, positionMm: Vec3, heading: number): Vec3 {
  return ry(-heading, sub(w, positionMm));
}

export function headOf(pose: BodyPose, positionMm: Vec3, heading: number): Vec3 {
  return toWorld(bodyPoints(pose).find((b) => b.name === "head")!.p, positionMm, heading);
}

/** Насколько тело ушло под пол или ступени (мм, плюс — провалилось) и где сильнее всего. */
export function penetration(pose: BodyPose, positionMm: Vec3, heading: number, floor: (x: number, z: number) => number): { depth: number; part: string } {
  let depth = -Infinity;
  let part = "";
  for (const b of bodyPoints(pose)) {
    const w = toWorld(b.p, positionMm, heading);
    const d = floor(w[0], w[2]) - (w[1] - b.r);
    if (d > depth) [depth, part] = [d, b.name];
  }
  return { depth, part };
}

type Floor = (x: number, z: number) => number;

/** Насколько точки с этими именами ушли под пол, мм (минус — над полом). */
function depthOf(pose: BodyPose, names: readonly string[], positionMm: Vec3, heading: number, floor: Floor): number {
  let depth = -Infinity;
  for (const b of bodyPoints(pose, 0)) {
    if (!names.includes(b.name)) continue;
    const w = toWorld(b.p, positionMm, heading);
    depth = Math.max(depth, floor(w[0], w[2]) - (w[1] - b.r));
  }
  return depth;
}

/** Конечности: два сустава и точки, которые не должны уйти под пол. Колено не разгибается назад, локоть — тоже. */
type Limb = { a: keyof Joints; b: keyof Joints; pts: readonly string[]; bMin: number; bMax: number };
const LIMBS: readonly Limb[] = [
  { a: "hipL", b: "kneeL", pts: ["kneeL", "toeL", "heelL"], bMin: 0, bMax: 2.4 },
  { a: "hipR", b: "kneeR", pts: ["kneeR", "toeR", "heelR"], bMin: 0, bMax: 2.4 },
  { a: "armL", b: "elbowL", pts: ["elbowL", "handL"], bMin: -2.4, bMax: 0.05 },
  { a: "armR", b: "elbowR", pts: ["elbowR", "handR"], bMin: -2.4, bMax: 0.05 },
];
const ARM_LIMBS = LIMBS.slice(2);

/** Человек на ногах (не наклонён и не повёрнут): ноги ставятся на опору точным расчётом. */
function upright(pose: BodyPose): boolean {
  return Math.abs(pose.pitch) <= 0.35 && Math.abs(pose.roll) <= 0.1 && Math.abs(pose.twist) <= 0.1;
}

/** Высота точки тела в мире. */
function pointY(pose: BodyPose, name: string, positionMm: Vec3, heading: number): number {
  const b = bodyPoints(pose, 0).find((x) => x.name === name)!;
  return toWorld(b.p, positionMm, heading)[1];
}

/** Конечность, ушедшая под пол или ступень, поднимается на опору: два её сустава поворачиваются на наименьший
 * суммарный угол, который поднимает самую глубокую точку ровно до опоры (шаг Гаусса — Ньютона по высоте точки).
 * Рука, упёршаяся в пол, подламывается, нога на ступени сгибается. Ход непрерывный: сгиб растёт с глубиной. */
function liftLimbs(pose: BodyPose, positionMm: Vec3, heading: number, floor: Floor, limbs: readonly Limb[] = LIMBS): BodyPose {
  const j = { ...pose.j };
  /** На сколько суставу можно отойти от позы движения, рад: конечность уступает опоре, но не выворачивается. */
  const MAX = 1.2;
  const near = (v: number, v0: number) => Math.min(v0 + MAX, Math.max(v0 - MAX, v));
  for (const limb of limbs) {
    for (let it = 0; it < 5; it++) {
      const cur = { ...pose, j };
      let worst = { name: "", d: 0.5 };
      for (const n of limb.pts) {
        const d = depthOf(cur, [n], positionMm, heading, floor);
        if (d > worst.d) worst = { name: n, d };
      }
      if (!worst.name) break;
      const y0 = pointY(cur, worst.name, positionMm, heading);
      const h = 1e-3;
      const ga = (pointY({ ...pose, j: { ...j, [limb.a]: j[limb.a] + h } }, worst.name, positionMm, heading) - y0) / h;
      const gb = (pointY({ ...pose, j: { ...j, [limb.b]: j[limb.b] + h } }, worst.name, positionMm, heading) - y0) / h;
      const g2 = ga * ga + gb * gb;
      if (g2 < 1) break;
      let da = ((worst.d + 1) * ga) / g2;
      let db = ((worst.d + 1) * gb) / g2;
      const n = Math.hypot(da, db);
      if (n > 0.6) [da, db] = [(da * 0.6) / n, (db * 0.6) / n];
      j[limb.a] = near(j[limb.a] + da, pose.j[limb.a]);
      j[limb.b] = near(Math.min(limb.bMax, Math.max(limb.bMin, j[limb.b] + db)), pose.j[limb.b]);
    }
  }
  return { ...pose, j };
}

/** Стоит или идёт по ступеням: стопа над ступенью выше поднимается на неё — бедро и колено считаются заново
 * (две кости, сгиб колена вперёд), положение стопы вперёд-назад не меняется. Ход непрерывный по высоте опоры.
 * Стопа остаётся ровной, пока хватает сгиба голеностопа (ankleOf); дальше пятка отрывается и человек стоит
 * на носке — поэтому нужный подъём L находится за несколько проходов, пока носок или пятка не встанут на опору.
 * Применяется смягчённый подъём softLift(L): у прямой ноги сгиб колена растёт как √L, и без смягчения нога
 * дёргалась бы в момент, когда носок только коснулся края ступени. */
function plantLegs(pose: BodyPose, positionMm: Vec3, heading: number, floor: Floor): BodyPose {
  if (!upright(pose)) return pose;
  const j = { ...pose.j };
  for (const side of ["L", "R"] as const) {
    const [hk, kk] = side === "L" ? (["hipL", "kneeL"] as const) : (["hipR", "kneeR"] as const);
    const hip0 = j[hk];
    const knee0 = j[kk];
    // лодыжка относительно тазобедренного сустава (в системе корпуса); подъём на L — в той же системе
    const a = add(rx(hip0, [0, -THIGH, 0]), rx(hip0 + knee0, [0, -SHIN, 0]));
    const solve = (lift: number) => {
      if (lift <= 0) return [hip0, knee0] as const;
      const t = add(a, rx(-pose.pitch, [0, lift, 0]));
      // нога не длиннее себя: у прямой ноги ограничение — доли миллиметра, иначе любой подъём сразу сгибал бы колено
      const d = Math.min(THIGH + SHIN - 1e-3, Math.max(Math.abs(THIGH - SHIN) + 1, Math.hypot(t[1], t[2])));
      const phi = Math.atan2(-t[2], -t[1]);
      const alpha = Math.acos((THIGH * THIGH + d * d - SHIN * SHIN) / (2 * THIGH * d));
      const kappa = Math.PI - Math.acos((THIGH * THIGH + SHIN * SHIN - d * d) / (2 * THIGH * SHIN));
      return [phi - alpha, kappa] as const;
    };
    let need = 0;
    for (let pass = 0; pass < 8; pass++) {
      [j[hk], j[kk]] = solve(need);
      const dep = depthOf({ ...pose, j }, [`toe${side}`, `heel${side}`], positionMm, heading, floor);
      if (dep <= 0.3) break;
      need += dep;
    }
    [j[hk], j[kk]] = solve(softLift(need));
  }
  return { ...pose, j };
}

/** Сколько подошва может уйти в опору, мм: до SINK_DEAD — не поднимаем совсем, дальше подъём набирается плавно
 * (квадратично на 2·SINK_SOFT мм), потом — на всю глубину минус SINK_DEAD + SINK_SOFT. */
const SINK_DEAD = 4;
const SINK_SOFT = 8;
function softLift(need: number): number {
  const x = need - SINK_DEAD;
  if (x <= 0) return 0;
  return x < 2 * SINK_SOFT ? (x * x) / (4 * SINK_SOFT) : x - SINK_SOFT;
}

/** Поставить тело на пол и ступени: стоящий ставит стопы на ступени; конечности, ушедшие под опору, сгибаются;
 * если под опорой корпус или голова — тело приподнимается (weight — доля подъёма: 1 — целиком, 0 — поза как есть). */
export function onGround(pose: BodyPose, positionMm: Vec3, heading: number, floor: Floor, weight = 1, foldLegs = true): BodyPose {
  // у стоящего ноги ставит точный расчёт двух костей (plantLegs), подгибание по высоте точки — только руки:
  // иначе остаток в несколько миллиметров у носка дёргал бы ногу на каждой ступени.
  // foldLegs = false — ноги не подгибаются, тело опирается на них целиком (скатывается по ступеням)
  const up = upright(pose);
  const folded = liftLimbs(plantLegs(pose, positionMm, heading, floor), positionMm, heading, floor, up || !foldLegs ? ARM_LIMBS : LIMBS);
  const { depth } = penetration(folded, positionMm, heading, floor);
  if (depth <= 0 || weight <= 0) return folded;
  return { ...folded, root: [folded.root[0], folded.root[1] + depth * weight, folded.root[2]] };
}

// ---------------------------------------------------------------------------
// Основные позы
// ---------------------------------------------------------------------------

export function pose(root: Vec3, j: Partial<Joints> = {}, pitch = 0, twist = 0, roll = 0): BodyPose {
  return { root, pitch, roll, twist, j: { ...NEUTRAL, ...j } };
}

/** Стоит или идёт: ноги и руки качаются по пройденному пути (шаг 700 мм — полпериода). */
export function standPose(strideMm: number, walking: boolean): BodyPose {
  const ph = (strideMm / 700) * Math.PI;
  const s = walking ? Math.sin(ph) : 0;
  const lift = walking ? Math.max(0, Math.cos(ph)) : 0;
  const liftR = walking ? Math.max(0, -Math.cos(ph)) : 0;
  return pose([0, HIP_Y, 0], {
    hipL: -0.42 * s, hipR: 0.42 * s, kneeL: 0.7 * lift, kneeR: 0.7 * liftR,
    armL: 0.35 * s, armR: -0.35 * s, elbowL: walking ? -0.25 : -0.1, elbowR: walking ? -0.25 : -0.1,
    lean: walking ? 0.06 : 0,
  });
}

/** Сидит на стуле (корпус наклонён на lean) или на полу. limp — без сознания, руки повисли. */
export function sitPose(lean: number, limp = 0, onFloor = false): BodyPose {
  if (onFloor) {
    return pose([0, SEAT_HIP, 0], { hipL: -1.5, hipR: -1.4, kneeL: 0.1, kneeR: 0.25, armL: 0.5, armR: 0.45, elbowL: 0, elbowR: 0, lean: -0.15 });
  }
  const arm = -0.75 - Math.min(lean, 0.6) * 0.5;
  const armL = arm + (-lean - arm) * limp;
  return pose([0, SEAT_HIP, 0], {
    hipL: -1.5, hipR: -1.45, kneeL: 1.45, kneeR: 1.4, armL, armR: armL + 0.05,
    elbowL: -0.6 * (1 - limp), elbowR: -0.6 * (1 - limp), lean, neck: 0.5 * limp,
  });
}

/** Суставы лежащего. На спине: одно колено чуть согнуто вверх, пятки на полу, руки вдоль тела.
 * Ничком: колени чуть согнуты (носки не упираются в пол), одна рука под головой. Тащат за плечи: ноги прямые,
 * пятки волочатся, руки подняты к тому, кто тянет. pitch — голова выше таза (на ступени): ноги в тазу
 * разгибаются на тот же угол и остаются на полу. */
export function lieJoints(prone: boolean, dragged = false, pitch = 0): Joints {
  // сгиб в тазу, при котором ноги лежат на полу: ничком — назад (плюс), на спине — вперёд (минус)
  const flat = prone ? pitch : -pitch;
  const legs = dragged
    ? { hipL: -0.06, kneeL: 0.12, hipR: -0.02, kneeR: 0.06 }
    : prone
      ? { hipL: 0.04, kneeL: 0.35, hipR: 0.02, kneeR: 0.15 }
      : { hipL: -0.32, kneeL: 0.6, hipR: -0.06, kneeR: 0.1 };
  return {
    ...NEUTRAL,
    hipL: legs.hipL + flat, hipR: legs.hipR + flat, kneeL: legs.kneeL, kneeR: legs.kneeR,
    armL: dragged ? -2.9 : prone ? -2.4 : 0.1,
    armR: dragged ? -2.8 : prone ? 0.2 : -0.25,
    elbowL: -0.3, elbowR: -0.3,
  };
}

/** Лежит головой по heading фигуры (голова выше середины тела на pitch), на спине или ничком. */
export function liePose(pitch: number, prone: boolean, dragged = false): BodyPose {
  const root: Vec3 = [0, LIE_Y + LIE_HIP * Math.sin(pitch), LIE_HIP * Math.cos(pitch)];
  return { root, pitch: Math.PI / 2 - pitch, roll: 0, twist: prone ? 0 : Math.PI, j: lieJoints(prone, dragged, pitch) };
}

/** Та же поза лёжа на спине, но в системе того, кто падал навзничь: смотрел в обратную сторону, голова сзади. */
export function lieBackPose(pitch: number): BodyPose {
  const root: Vec3 = [0, LIE_Y + LIE_HIP * Math.sin(pitch), -LIE_HIP * Math.cos(pitch)];
  return { root, pitch: -(Math.PI / 2 - pitch), roll: 0, twist: 0, j: lieJoints(false, false, pitch) };
}

/** Поза фигуры, если реконструкция не задала её сама: стоит, идёт, сидит или лежит. */
export function figurePose(f: {
  pose: "standing" | "sitting" | "lying";
  walking: boolean;
  strideMm: number;
  onFloor?: boolean;
  lean?: number;
  pitch?: number;
  prone?: boolean;
  weapon?: boolean;
  body?: BodyPose;
}): BodyPose {
  if (f.body) return f.body;
  if (f.pose === "lying") return liePose(f.pitch ?? 0, !!f.prone);
  if (f.pose === "sitting") return sitPose(f.lean ?? 0.08, (f.lean ?? 0) > 1 ? 1 : 0, f.onFloor);
  const p = standPose(f.strideMm, f.walking);
  if (f.weapon && !f.walking) p.j.armR = -0.2;
  return p;
}
