// Движения тела в событии версии: как человек падает (по механизму и фазам из физики сервера), как бьёт,
// толкает, тащит и как его тащат. Тайминги и углы поворота считает сервер (backend/experts/physics.py) —
// здесь они только превращаются в суставную позу. Поза — в системе стойки: начало — где стояли ступни
// перед падением, лицо к +z. В конце падения поза плавно совпадает с позой лёжа (end), чтобы не было скачка.

import type { EventPlan } from "../types/generated";
import {
  type BodyPose, type Joints, HIP_Y, LIE_HIP, LIE_Y, NEUTRAL, THIGH, clamp01, lerp, lerp3, lerpJoints, lerpPose, lieJoints, pose, rx, sitPose, smooth,
} from "./body.ts";
import type { Vec3 } from "./units.ts";

/** Длина ноги от тазобедренного сустава до подошвы, мм. */
const LEG = 915;
/** Защитная реакция: руки выставляются через столько секунд после потери равновесия. */
export const REACTION_S = 0.25;

export interface FallSpec {
  mechanism: string;
  plan: EventPlan;
  /** Фазы от начала падения, с. */
  phases: { kind: string; from: number; to: number }[];
  /** Поза лёжа в конце, в системе стойки. */
  end: BodyPose;
  /** Высота ступни над полом стойки (ступенька стремянки), мм. */
  support: number;
  /** Высота сустава, когда сел на пол или ступень (в системе стойки), мм. */
  seatY: number;
  /** Толкнули на лестнице: на сколько ниже стойки опора шага вперёд (ступень ниже), мм; минус — ниже. */
  stepY?: number;
}

/** Кривая хода поворота из физики (равные доли времени) → доля поворота в момент k. */
export function curveAt(curve: number[] | undefined, k: number): number {
  if (!curve || curve.length < 2) return k * k;
  const x = clamp01(k) * (curve.length - 1);
  const i = Math.min(curve.length - 2, Math.floor(x));
  return lerp(curve[i], curve[i + 1], x - i);
}

export function fallDuration(plan: EventPlan): number {
  return plan.phases.reduce((s, p) => s + p.durationS, 0);
}

/** Фазы плана подряд от нуля. */
export function phaseTimes(plan: EventPlan): FallSpec["phases"] {
  let t = 0;
  return plan.phases.map((p) => {
    const out = { kind: p.kind, from: t, to: t + p.durationS };
    t += p.durationS;
    return out;
  });
}

function phaseAt(spec: FallSpec, tau: number): { kind: string; k: number; last: boolean } {
  const ph = spec.phases;
  for (let i = 0; i < ph.length; i++) {
    if (tau < ph[i].to || i === ph.length - 1) {
      const d = ph[i].to - ph[i].from;
      return { kind: ph[i].kind, k: clamp01(d > 0 ? (tau - ph[i].from) / d : 1), last: i === ph.length - 1 };
    }
  }
  return { kind: ph[ph.length - 1].kind, k: 1, last: true };
}

const P = (plan: EventPlan, key: string, fallback: number) => plan.params?.[key] ?? fallback;
/** Тело повернулось на θ вокруг опоры pivot (ступни или колени) на расстоянии len от неё до таза. */
const around = (pivot: Vec3, theta: number, len: number): Vec3 => {
  const r = rx(theta, [0, len, 0]);
  return [pivot[0] + r[0], pivot[1] + r[1], pivot[2] + r[2]];
};
/** Нога ступнёй на полу: угол бедра в мире при высоте сустава y над опорой (минус — вперёд). */
const legOnFloor = (y: number) => -Math.acos(Math.min(1, Math.max(0, y / LEG)));

// ---------------------------------------------------------------------------
// Падения
// ---------------------------------------------------------------------------

/** Защитная реакция рук при падении вперёд: через REACTION_S руки идут вперёд-вниз к полу. */
function catchArms(tau: number, impactK: number): Partial<Joints> {
  const r = smooth(REACTION_S, REACTION_S + 0.22, tau);
  const brace = smooth(0.85, 1, impactK);
  return {
    armL: lerp(-0.4, -2.2, r), armR: lerp(0.3, -2.1, r),
    elbowL: lerp(-0.3, -0.15, r) - 0.9 * brace, elbowR: lerp(-0.3, -0.15, r) - 0.9 * brace,
    spreadL: -0.06 - 0.25 * r, spreadR: 0.06 + 0.25 * r,
  };
}

/** Опрокидывание вперёд вокруг ступни (споткнулся, промахнулся мимо ступени, после толчка). Опорная нога (pivotLeg)
 * прямая и стоит ступнёй в точке опоры; вторая идёт от free0 к free1 (бедро, колено) — пытается шагнуть или отстаёт. */
function topple(plan: EventPlan, k: number, tau: number, pivot: Vec3, limp: boolean, pivotLeg: "L" | "R", free0: [number, number], free1: [number, number]): BodyPose {
  const th0 = P(plan, "toppleStartRad", 0.05);
  const th1 = P(plan, "toppleEndRad", Math.PI / 2);
  const th = lerp(th0, th1, curveAt(plan.curves?.topple, k));
  const arms = limp ? { armL: lerp(0.1, -0.4, k), armR: lerp(0.15, -0.3, k), elbowL: -0.1, elbowR: -0.1 } : catchArms(tau, k);
  const s = smooth(0, 1, k);
  const stance = { hip: -0.05 * k, knee: 0 };
  const free = { hip: lerp(free0[0], free1[0], s), knee: lerp(free0[1], free1[1], s) };
  const [l, r] = pivotLeg === "L" ? [stance, free] : [free, stance];
  return pose(around(pivot, th, HIP_Y), {
    hipL: l.hip, kneeL: l.knee, hipR: r.hip, kneeR: r.knee,
    lean: lerp(0.1, 0.25, k), neck: limp ? lerp(0.6, 0.3, k) : lerp(-0.1, -0.35, k), ...arms,
  }, th);
}

function fallRaw(spec: FallSpec, tau: number): BodyPose {
  const { plan } = spec;
  const { kind, k } = phaseAt(spec, tau);
  const m = spec.mechanism;
  const backward = !!plan.backward;

  if (m === "fall_from_height") {
    const s = spec.support;
    const rel = P(plan, "releaseRad", 0.3);
    const land = P(plan, "landTrunkRad", 0.75);
    const hipLand = P(plan, "hipLandMm", 660);
    if (kind === "climb") {
      // две ступеньки вверх, по очереди ногами
      const step = Math.min(1, k * 2);
      const y = HIP_Y + s * smooth(0, 1, k);
      return pose([0, y, 60 * k], {
        hipL: -0.9 * Math.sin(Math.PI * step) * (k < 0.5 ? 1 : 0), kneeL: 1.2 * Math.sin(Math.PI * step) * (k < 0.5 ? 1 : 0),
        hipR: -0.9 * Math.sin(Math.PI * Math.max(0, k * 2 - 1)), kneeR: 1.2 * Math.sin(Math.PI * Math.max(0, k * 2 - 1)),
        armL: -0.6, armR: -0.7, elbowL: -0.8, elbowR: -0.8, lean: 0.12,
      });
    }
    const top: Vec3 = [0, s, 60];
    if (kind === "reach") {
      // тянется к верхней полке: руки вверх, на носках, голова запрокинута
      const r = smooth(0, 0.6, k);
      return pose([0, s + HIP_Y + 30 * r, 60], { armL: -2.9 * r - 0.6 * (1 - r), armR: -2.8 * r - 0.7 * (1 - r), elbowL: -0.3, elbowR: -0.3, lean: -0.06 * r, neck: -0.45 * r });
    }
    if (kind === "lose_balance") {
      // заваливается назад вокруг носков; руки крутят «мельницу», ищут опору
      const th = lerp(0.03, rel, curveAt(plan.curves?.lose_balance, k));
      const mill = Math.sin(k * Math.PI * 1.5);
      return pose(around(top, -th, HIP_Y + 30), {
        armL: -2.9 + 1.4 * k + 0.5 * mill, armR: -2.8 + 1.2 * k - 0.5 * mill, spreadL: -0.06 - 0.5 * k, spreadR: 0.06 + 0.5 * k,
        elbowL: -0.3, elbowR: -0.3, lean: lerp(-0.06, 0.15, k), neck: lerp(-0.45, 0.2, k), hipL: -0.1 * k, hipR: -0.25 * k,
      }, -th);
    }
    const release = around(top, -rel, HIP_Y + 30);
    const landAt: Vec3 = [0, spec.seatY, -hipLand];
    if (kind === "flight") {
      // таз летит по баллистике, тело вращается с той же скоростью; ноги подтягиваются
      const T = Math.max(0.05, spec.phases.find((p) => p.kind === "flight")!.to - spec.phases.find((p) => p.kind === "flight")!.from);
      const t = k * T;
      const g = 9810;
      const vy = (landAt[1] - release[1] + 0.5 * g * T * T) / T;
      const y = release[1] + vy * t - 0.5 * g * t * t;
      const z = lerp(release[2], landAt[2], k);
      const th = lerp(rel, land, k);
      // ноги подтягиваются и к приземлению приходят в позу сидящего на полу (начало следующей фазы)
      const sit = legOnFloor(spec.seatY) + land;
      return pose([0, y, z], {
        hipL: lerp(-0.1, sit - 0.5, k), hipR: lerp(-0.25, sit - 0.4, k), kneeL: lerp(0, 1.0, k), kneeR: lerp(0, 0.8, k),
        // руки продолжают движение из «мельницы» (конец потери равновесия) и уходят за голову
        armL: lerp(-2.0, -2.4, k), armR: lerp(-1.1, -2.2, k), spreadL: lerp(-0.56, -0.5, k), spreadR: lerp(0.56, 0.5, k),
        elbowL: lerp(-0.3, -0.4, k), elbowR: lerp(-0.3, -0.4, k), lean: lerp(0.15, 0.3, k), neck: lerp(0.2, 0.45, k),
      }, -th);
    }
    // whip: сел на пол, корпус «хлыстом» запрокидывается, затылок бьётся о пол. Голова идёт вместе с корпусом
    // (как в расчёте сервера): спина и шея не добавляют своего поворота — подбородок прижат к груди
    const th = lerp(land, P(plan, "whipEndRad", Math.PI / 2), curveAt(plan.curves?.whip, k));
    const legs = legOnFloor(spec.seatY);
    // сидит на полу: бедро уходит вверх на половину сгиба колена, голень — вниз, ступня остаётся на полу
    const kL = lerp(1.0, 0.3, k);
    const kR = lerp(0.8, 0.15, k);
    return pose(landAt, {
      hipL: legs + th - kL / 2, hipR: legs + th - kR / 2, kneeL: kL, kneeR: kR,
      armL: lerp(-2.4, -2.7, k), armR: lerp(-2.2, -2.5, k), spreadL: -0.5, spreadR: 0.5, elbowL: -0.4, elbowR: -0.4,
      lean: 0.3, neck: 0.45,
    }, -th);
  }

  if (m === "slip" || (m === "misstep" && backward)) {
    const seat = P(plan, "seatMm", 200);
    const trunk0 = P(plan, "trunkStartRad", 0.5);
    const trunk1 = P(plan, "backFallEndRad", Math.PI / 2);
    const yStart = HIP_Y - 30;
    if (kind === "slip") {
      // ступни уезжают вперёд, корпус отклоняется назад, руки взлетают
      const y = lerp(HIP_Y, yStart, k);
      const pitch = -0.12 * k;
      const legs = legOnFloor(y) - 0.15 * k;
      return pose([0, y, -30 * k], {
        hipL: legs - pitch, hipR: legs - pitch - 0.1 * k, kneeL: 0.1, kneeR: 0.15,
        armL: -0.6 * k, armR: -0.7 * k, spreadL: -0.06 - 0.2 * k, spreadR: 0.06 + 0.2 * k, elbowL: -0.3, elbowR: -0.3, neck: 0.1 * k,
      }, pitch);
    }
    if (kind === "sit_drop") {
      // таз падает почти свободно (y ∝ t²) и садится на пол или ступень
      const y = lerp(yStart, spec.seatY, k * k);
      const pitch = lerp(-0.12, -trunk0, k);
      const legs = legOnFloor(Math.max(0, y));
      const kL = lerp(0.1, 0.3, k);
      const kR = lerp(0.15, 0.4, k);
      return pose([0, y, lerp(-30, -seat, k)], {
        hipL: legs - pitch - kL / 2, hipR: legs - pitch - kR / 2, kneeL: kL, kneeR: kR,
        armL: lerp(-0.6, -1.6, k), armR: lerp(-0.7, -1.5, k), spreadL: -0.26, spreadR: 0.26, elbowL: -0.4, elbowR: -0.4, neck: lerp(0.1, 0.35, k),
      }, pitch);
    }
    const legs = legOnFloor(LIE_Y);
    const seatAt: Vec3 = [0, spec.seatY, -seat];
    const th = kind === "back_fall" ? lerp(trunk0, trunk1, curveAt(plan.curves?.back_fall, k)) : trunk1;
    const kL = 0.3 * (1 - (kind === "slide" ? k : 0));
    const kR = 0.4 * (1 - (kind === "slide" ? k : 0));
    const lying = pose(seatAt, {
      hipL: legs + th - kL / 2, hipR: legs + th - kR / 2, kneeL: kL, kneeR: kR,
      armL: lerp(-1.6, -2.6, kind === "back_fall" ? k : 1), armR: lerp(-1.5, -2.4, kind === "back_fall" ? k : 1),
      spreadL: -0.3, spreadR: 0.3, elbowL: -0.4, elbowR: -0.4,
      neck: kind === "back_fall" ? lerp(0.35, -0.2, smooth(0.6, 1, k)) : 0.2,
    }, -th);
    if (kind !== "slide") return lying;
    // съезжает на спине вниз по ступеням ногами вперёд: разгоняется, подпрыгивает на рёбрах, у пола резко встаёт
    const s = k * k;
    const steps = P(plan, "slideMm", 1200) / Math.max(1, plan.runMm ?? 300);
    const bump = Math.abs(Math.sin(s * steps * Math.PI)) * (1 - smooth(0.85, 1, k));
    const root = lerp3(seatAt, spec.end.root, s);
    root[1] += 25 * bump;
    const p = lerpPose(lying, { ...spec.end, root }, smooth(0, 1, s));
    p.root = root;
    p.pitch += 0.05 * bump;
    p.j.neck = lerp(0.2, -0.3, smooth(0.9, 1, k));
    return p;
  }

  if (m === "push") {
    const step = P(plan, "stepMm", 600);
    const th0 = P(plan, "toppleStartRad", 0.15);
    // руки: от толчка отлетают назад, потом — защитная реакция (вперёд к полу), без скачка между фазами
    const thrown = { armL: 0.4, armR: 0.45, spreadL: -0.41, spreadR: 0.41, elbowL: -0.1, elbowR: -0.1 };
    if (kind === "shove") {
      // толчок в спину: корпус бросает вперёд, голова запаздывает, руки отлетают назад
      return pose([0, HIP_Y, 200 * k], {
        lean: 0.2 * k, neck: -0.3 * Math.sin(Math.PI * k), armL: thrown.armL * k, armR: thrown.armR * k,
        spreadL: lerp(-0.06, thrown.spreadL, k), spreadR: lerp(0.06, thrown.spreadR, k),
      }, 0.08 * k);
    }
    if (kind === "stagger") {
      // шаг вперёд, чтобы удержаться: не успевает
      const end = around([0, spec.stepY ?? 0, step], th0, HIP_Y);
      const ca = catchArms(tau, 0);
      const a = smooth(0, 1, k);
      // левая нога выносится вперёд и встаёт на опору шага (ступень ниже) — дальше тело опрокидывается вокруг неё
      return pose(lerp3([0, HIP_Y, 200], end, k), {
        hipL: -0.7 * Math.sin(Math.PI * k), kneeL: 0.7 * Math.sin(Math.PI * k), hipR: 0.35 * k, kneeR: 0.55 * k,
        lean: lerp(0.2, 0.1, k), neck: -0.1 * k,
        armL: lerp(thrown.armL, ca.armL!, a), armR: lerp(thrown.armR, ca.armR!, a), spreadL: lerp(thrown.spreadL, ca.spreadL!, a),
        spreadR: lerp(thrown.spreadR, ca.spreadR!, a), elbowL: lerp(thrown.elbowL, ca.elbowL!, a), elbowR: lerp(thrown.elbowR, ca.elbowR!, a),
      }, lerp(0.08, th0, k));
    }
    return topple(plan, k, tau, [0, spec.stepY ?? 0, step], false, "L", [0.35, 0.55], [0.55, 0.9]);
  }

  if (m === "collapse") {
    const knee = P(plan, "kneeMm", 500);
    if (kind === "buckle") {
      // ноги подламываются: таз падает почти свободно, колени к полу, голова падает на грудь
      const y = lerp(HIP_Y, knee + 10, k * k);
      return pose([0, y, 150 * k], {
        hipL: -0.1 * k, hipR: -0.15 * k, kneeL: (Math.PI / 2) * k, kneeR: (Math.PI / 2 - 0.1) * k,
        lean: 0.35 * k, neck: 0.6 * k, armL: 0.15 * k, armR: 0.1 * k, elbowL: -0.05, elbowR: -0.05,
      });
    }
    const kneeAt: Vec3 = [0, knee + 10 - THIGH, 150];
    const th = lerp(P(plan, "toppleStartRad", 0.1), P(plan, "toppleEndRad", Math.PI / 2), curveAt(plan.curves?.topple, k));
    return pose(around(kneeAt, th, THIGH), {
      hipL: -0.1 * (1 - k), hipR: -0.15 * (1 - k), kneeL: Math.max(0, Math.PI / 2 - th), kneeR: Math.max(0, Math.PI / 2 - 0.1 - th),
      lean: lerp(0.35, 0.05, k), neck: lerp(0.6, 0.25, k), armL: lerp(0.15, -0.3, k), armR: lerp(0.1, -0.2, k), elbowL: -0.05, elbowR: -0.05,
    }, th);
  }

  // споткнулся или промахнулся мимо ступени: ступня зацепилась, тело опрокидывается вперёд вокруг неё
  // шёл, правая нога в шаге зацепилась (или не нашла ступени): тело продолжает движение и опрокидывается вокруг
  // неё; левая выносится вперёд, чтобы шагнуть, но не успевает
  if (kind === "catch") {
    const th = P(plan, "toppleStartRad", 0.05) * k;
    return pose(around([0, 0, 0], th, HIP_Y), {
      hipL: lerp(0.3, 0.1, k), kneeL: lerp(0.2, 0.6, k), hipR: 0, kneeR: 0, armL: lerp(0.15, -0.4, k), armR: lerp(-0.15, 0.3, k),
      elbowL: -0.25, elbowR: -0.25, lean: 0.1 * k, neck: -0.1 * k,
    }, th);
  }
  return topple(plan, k, tau, [0, 0, 0], false, "R", [0.1, 0.6], [-0.6, 0.9]);
}

/** Поза падения в момент tau от его начала (система стойки). В последней фазе к позе добавляется поправка,
 * которая плавно доводит её до позы лёжа (end): поправка — постоянная разница между концом модели и end,
 * поэтому скорость движения не гасится и голова встречает пол с той скоростью, которую дала физика. */
export function fallPose(spec: FallSpec, tau: number): BodyPose {
  const raw = fallRaw(spec, tau);
  const ph = spec.phases;
  const lastTo = ph[ph.length - 1].to;
  // поправка к конечной позе (так, как нашли) набирается за последние FIX_S секунды падения или за всю
  // последнюю фазу, если она длиннее: в короткой последней фазе (удар о пол — 0,14 с) она добавила бы
  // голове лишние метры в секунду, а руки «перелетали» бы из-за головы вдоль тела быстрее, чем падает тело
  const from = Math.min(ph[ph.length - 1].from, Math.max(ph[0].from, lastTo - FIX_S));
  const w = smooth(from, lastTo, tau);
  if (w <= 0) return raw;
  return offsetPose(raw, fallRaw(spec, lastTo), spec.end, w);
}

/** За сколько секунд до конца падения поза начинает приходить в конечную. */
const FIX_S = 0.5;

/** raw + w·(to − from): поза raw, сдвинутая на долю w разницы двух поз. */
function offsetPose(raw: BodyPose, from: BodyPose, to: BodyPose, w: number): BodyPose {
  const d = (a: number, b: number) => (b - a) * w;
  const j = { ...raw.j };
  for (const key of Object.keys(j) as (keyof Joints)[]) j[key] = raw.j[key] + d(from.j[key], to.j[key]);
  return {
    root: [raw.root[0] + d(from.root[0], to.root[0]), raw.root[1] + d(from.root[1], to.root[1]), raw.root[2] + d(from.root[2], to.root[2])],
    pitch: raw.pitch + d(from.pitch, to.pitch),
    roll: raw.roll + d(from.roll, to.roll),
    twist: raw.twist + d(from.twist, to.twist),
    j,
  };
}

/** Доля «прижатия к полу» в момент tau: в самом конце тело уже лежит ровно как end. */
export function groundWeight(spec: FallSpec, tau: number): number {
  const { k, last } = phaseAt(spec, tau);
  return last ? 1 - smooth(0.85, 1, k) : 1;
}

// ---------------------------------------------------------------------------
// Удар, толчок, волочение — тот, кто нападает
// ---------------------------------------------------------------------------

export interface StrikeTiming {
  windup: number;
  blow: number;
  recover: number;
  /** Моменты попадания от начала действия, с. */
  contacts: number[];
}

export function strikeTiming(plan: EventPlan | null): StrikeTiming {
  const windup = plan?.strikeWindupS ?? 0.4;
  const blow = plan?.strikeBlowS ?? 0.15;
  const recover = plan?.strikeRecoverS ?? 0.3;
  const n = Math.max(1, plan?.blows ?? 2);
  const contacts: number[] = [];
  let t = windup + blow;
  for (let i = 0; i < n; i++) {
    contacts.push(t);
    t += recover + windup * 0.7 + blow;
  }
  return { windup, blow, recover, contacts };
}

export const strikeDuration = (s: StrikeTiming) => s.contacts[s.contacts.length - 1] + s.recover;

/** Удар сверху правой рукой с предметом: замах (рука за голову), быстрый удар вниз, возврат; ударов несколько. */
export function strikerPose(s: StrikeTiming, tau: number): BodyPose {
  const up = { armR: -2.9, elbowR: -1.25, lean: -0.12, armL: -0.5 };
  const hit = { armR: -0.95, elbowR: -0.1, lean: 0.3, armL: -0.3 };
  const mid = { armR: -1.7, elbowR: -0.6, lean: 0.12, armL: -0.4 };
  const rest = { armR: -0.2, elbowR: -0.1, lean: 0, armL: 0 };
  // начало и конец — как стоит с предметом в руке (figurePose)
  // ключевые кадры: [время, поза]
  const keys: [number, typeof up][] = [[0, rest]];
  s.contacts.forEach((c, i) => {
    keys.push([c - s.blow, up], [c, hit], [c + s.recover, i === s.contacts.length - 1 ? rest : mid]);
  });
  let a = keys[0];
  let b = keys[keys.length - 1];
  for (let i = 0; i + 1 < keys.length; i++) {
    if (tau >= keys[i][0] && tau <= keys[i + 1][0]) {
      [a, b] = [keys[i], keys[i + 1]];
      break;
    }
  }
  if (tau > keys[keys.length - 1][0]) a = b;
  const span = b[0] - a[0];
  const raw = span > 0 ? clamp01((tau - a[0]) / span) : 1;
  // удар — с ускорением (в момент попадания кисть в полтора раза быстрее средней скорости удара), замах и возврат — плавно
  const k = a[1] === up && b[1] === hit ? 0.5 * raw + 0.5 * raw * raw : smooth(0, 1, raw);
  const v = (key: keyof typeof up) => lerp(a[1][key], b[1][key], k);
  // стойка: шаг левой вперёд — в начале встаёт в неё, в конце возвращается; кисть с предметом — как у стоящего
  const end = keys[keys.length - 1][0];
  const st = smooth(0, 0.25, tau) * (1 - smooth(end - 0.25, end, tau));
  return pose([0, HIP_Y, 0], { armR: v("armR"), elbowR: v("elbowR"), lean: v("lean"), armL: v("armL"), elbowL: lerp(-0.1, -0.3, st), hipL: -0.35 * st, hipR: 0.15 * st, kneeR: 0.1 * st });
}

/** Толчок двумя руками: шаг вперёд, руки выпрямляются на уровне груди. */
export function shovePose(k: number): BodyPose {
  // руки к груди (согнуты), резкий толчок — руки выпрямляются, потом опускаются
  const prep = smooth(0, 0.3, k);
  const go = smooth(0.3, 0.55, k);
  const back = smooth(0.75, 1, k);
  const up = prep * (1 - back);
  return pose([0, HIP_Y, 0], {
    armL: lerp(-0.9 * prep, -1.5, go) * (1 - back), armR: lerp(-0.9 * prep, -1.5, go) * (1 - back),
    elbowL: lerp(-0.1, -1.4, up) * (1 - go) + -0.1 * go, elbowR: lerp(-0.1, -1.4, up) * (1 - go) + -0.1 * go,
    lean: 0.28 * go * (1 - back), hipL: -0.45 * go * (1 - back), hipR: 0.2 * go * (1 - back), kneeL: 0.15 * go * (1 - back),
  });
}

/** Тащит за плечи, пятясь: согнулся, руки под мышками, шаги в такт рывкам. */
export function draggerPose(strideMm: number, pulling: boolean): BodyPose {
  const ph = (strideMm / 500) * Math.PI;
  const s = Math.sin(ph);
  return pose([0, HIP_Y - 120, 0], {
    lean: pulling ? 0.5 : 0.65, hipL: -0.55 + 0.3 * s, hipR: -0.55 - 0.3 * s, kneeL: 0.5 + 0.25 * Math.max(0, Math.cos(ph)), kneeR: 0.5 + 0.25 * Math.max(0, -Math.cos(ph)),
    armL: -1.0, armR: -1.0, elbowL: pulling ? -0.2 : -0.5, elbowR: pulling ? -0.2 : -0.5, neck: 0.3,
  });
}

/** Ход волочения рывками: тянет 3/4 цикла, на 1/4 перехватывает. Доля пути в момент k ∈ [0, 1] и тянет ли сейчас. */
export function jerky(k: number, pulls: number): { k: number; pulling: boolean } {
  const n = Math.max(1, pulls);
  const x = clamp01(k) * n;
  const i = Math.min(n - 1, Math.floor(x));
  const f = x - i;
  const pull = Math.min(1, f / 0.75);
  return { k: (i + smooth(0, 1, pull)) / n, pulling: f < 0.75 };
}

// ---------------------------------------------------------------------------
// Пострадавший при ударе сидя и когда его тащат
// ---------------------------------------------------------------------------

/** Сидит, его бьют: первый удар — голову бросает вперёд, оглушён, оседает обратно; второй (contacts[1]) — валится на стол. */
export function struckSitting(lean0: number, s: StrikeTiming, tau: number, slump: { durationS: number; curve?: number[]; end: number }): BodyPose {
  const last = s.contacts[s.contacts.length - 1];
  if (tau < last) {
    let jolt = 0;
    for (const c of s.contacts.slice(0, -1)) {
      if (tau >= c) jolt = Math.max(jolt, Math.sin(Math.PI * clamp01((tau - c) / 0.18)) + (1 - smooth(c + 0.18, last - 0.3, tau)) * 0.3);
    }
    const p = sitPose(lean0 + 0.1 * jolt);
    p.j.neck = 0.4 * jolt;
    return p;
  }
  const k = clamp01((tau - last) / Math.max(0.05, slump.durationS));
  const lean = lerp(lean0, slump.end, curveAt(slump.curve, k));
  return slumped(lean, smooth(0, 1, k), lerp(0.3, SLUMP_NECK, k));
}

/** Шея обмякшего, который лёг лбом на стол: голова почти продолжает корпус. */
export const SLUMP_NECK = 0.12;

/** Сидит без сознания (или оседает): корпус наклонён на lean, руки повисли на limp. */
export function slumped(lean: number, limp = 1, neck = SLUMP_NECK): BodyPose {
  const p = sitPose(lean, limp);
  p.j.neck = neck;
  return p;
}

/** Стаскивают со стула вбок (side: +1 — к +x фигуры, −1 — к −x), за плечи: корпус поднимают со стола, таз съезжает
 * с сиденья, тело ложится на пол на спину, головой к тому, кто тянет. Начало — обмякшая поза за столом (slumped),
 * конец — та же поза, что у тела, которое тащат (draggedPose), в системе сидящего. Спинка стула остаётся сбоку. */
export function pulledOffChair(k: number, lean: number, seatY: number, side: 1 | -1 = 1): BodyPose {
  const e = smooth(0, 1, k);
  const start = slumped(lean);
  const end: BodyPose = {
    root: [side * (600 + LIE_HIP), LIE_Y - seatY, 0],
    pitch: 0,
    roll: -side * (Math.PI / 2),
    twist: -side * (Math.PI / 2),
    j: { ...lieJoints(false, true), lean: 0.35 },
  };
  const p = lerpPose(start, end, e);
  // корпус сначала поднимают (тянут за плечи вверх-вбок), потом он опускается на пол
  p.root = [p.root[0], p.root[1] + 180 * Math.sin(Math.PI * e), p.root[2]];
  return p;
}

/** Тащат за плечи, пятясь: на спине, верх тела приподнят, руки подняты к тому, кто тащит; пятки по полу. */
export function draggedPose(bump: number): BodyPose {
  return { root: [0, LIE_Y + 20 * bump, LIE_HIP], pitch: Math.PI / 2, roll: 0, twist: Math.PI, j: { ...lieJoints(false, true), lean: 0.35 + 0.05 * bump } };
}

export { NEUTRAL, lerpJoints };
