// Суставная фигура: node --test src/scene/body.test.ts.
// Стоящий стоит на подошвах, лежащий лежит на спине, стопа на ступени ставится точным расчётом и без рывков.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  HIP_Y, LIE_HEAD, ankleOf, bodyPoints, headOf, lieBackPose, liePose, onGround, penetration, pose, standPose, toWorld,
  type BodyPose,
} from "./body.ts";
import type { Vec3 } from "./units.ts";

const flat = () => 0;
/** Ступень высотой 150 мм на z ≥ 0, перед ней пол. Край — пандус 100 мм, как у сетки навигации. */
const step = (_x: number, z: number) => 150 * Math.min(1, Math.max(0, (z + 50) / 100));
const pts = (p: BodyPose, pos: Vec3 = [0, 0, 0], heading = 0) =>
  new Map(bodyPoints(p).map((b) => [b.name, { w: toWorld(b.p, pos, heading), r: b.r }] as const));
/** Нижняя точка подошвы (носок или пятка с её радиусом) над опорой floor, мм. */
function soleGap(p: BodyPose, side: "L" | "R", pos: Vec3, floor: (x: number, z: number) => number) {
  const m = pts(p, pos);
  return Math.min(...["toe", "heel"].map((n) => { const { w, r } = m.get(`${n}${side}`)!; return w[1] - r - floor(w[0], w[2]); }));
}

test("стоит на подошвах: ступни у пола, голова на росте человека", () => {
  const p = standPose(0, false);
  for (const side of ["L", "R"] as const) assert.ok(Math.abs(soleGap(p, side, [0, 0, 0], flat)) < 15, `${side}: ${soleGap(p, side, [0, 0, 0], flat)}`);
  const head = headOf(p, [0, 0, 0], 0);
  assert.ok(head[1] > 1550 && head[1] < 1800, `голова на ${Math.round(head[1])} мм`);
  // шар носка и пятки по замыслу уходит в пол на 2 мм (подошва 30 мм)
  assert.ok(penetration(p, [0, 0, 0], 0, flat).depth <= 2.5);
});

test("лежит на спине: голова на LIE_HEAD от точки тела, спина на опоре, сквозь неё не проходит", () => {
  // pitch — уклон, на котором лежит (на ступенях голова выше): опора с тем же уклоном, голова к +z
  for (const pitch of [0, 0.2, -0.15]) {
    const slope = (_x: number, z: number) => z * Math.tan(pitch);
    const p = liePose(pitch, false);
    const head = headOf(p, [0, 0, 0], 0);
    assert.ok(Math.abs(Math.hypot(head[2], head[1] - 112) * Math.cos(pitch) - LIE_HEAD * Math.cos(pitch)) < 80, `голова в ${head.map(Math.round)}`);
    const g = onGround(p, [0, 0, 0], 0, slope);
    const d = penetration(g, [0, 0, 0], 0, slope).depth;
    assert.ok(d <= 0.5 && d > -25, `уклон ${pitch}: глубина ${d.toFixed(1)}`);
  }
});

test("лёжа навзничь — та же поза, что лёжа на спине в обратной системе (heading + π)", () => {
  for (const pitch of [0, 0.15, -0.1]) {
    const a = pts(liePose(pitch, false), [1000, 0, 2000], 0.7);
    const b = pts(lieBackPose(pitch), [1000, 0, 2000], 0.7 + Math.PI);
    for (const name of ["head", "chestHigh", "chestLow", "pelvis", "kneeL", "kneeR"]) {
      if (!a.has(name)) continue;
      const [p, q] = [a.get(name)!.w, b.get(name)!.w];
      assert.ok(Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) < 1, `${name}: ${p.map(Math.round)} ≠ ${q.map(Math.round)}`);
    }
  }
});

test("голеностоп: стоя стопа ровная, у лежащего носок оттянут, сгиб — в пределах сустава", () => {
  const up = standPose(0, false);
  const m = pts(up);
  assert.ok(Math.abs(m.get("toeL")!.w[1] - m.get("heelL")!.w[1]) < 2, "стопа параллельна полу");
  // голень сильно наклонена вперёд (задняя нога на ступени): сгиб упирается в предел, пятка отрывается
  assert.equal(ankleOf(up, 0.3, 0.9), -0.85);
  const lying = liePose(0, false);
  assert.ok(Math.abs(ankleOf(lying, 0, 0) - 0.6) < 1e-9);
});

test("нога над ступенью встаёт на неё: подошва на опоре, сквозь ступень не проходит", () => {
  // идёт к ступени: правая (выставленная вперёд) нога над ступенью, левая — на полу
  for (const z of [-180, -120, -60]) {
    const raw = standPose(350, true);
    const g = onGround(raw, [0, 0, z], 0, step, 0);
    for (const side of ["L", "R"] as const) {
      // подошва (30 мм) может уйти в опору не больше чем на 12 мм — на глаз это незаметно
      const gap = soleGap(g, side, [0, 0, z], step);
      assert.ok(gap > -12.5, `z ${z}: ${side} в ступени на ${(-gap).toFixed(1)} мм`);
    }
    // если сырая нога уходила в ступень, после расчёта она стоит на ней (не висит над ней)
    if (soleGap(raw, "R", [0, 0, z], step) < 0) assert.ok(soleGap(g, "R", [0, 0, z], step) < 5);
  }
});

test("через край ступени нога ставится без рывков: суставы меняются плавно с шагом 2 мм", () => {
  for (const stride of [0, 200, 350, 500, 700, 900]) {
    let prev: BodyPose | null = null;
    for (let z = -400; z <= 200; z += 2) {
      const g = onGround(standPose(stride, true), [0, 0, z], 0, step, 0);
      if (prev) for (const k of ["hipL", "kneeL", "hipR", "kneeR"] as const) {
        const d = Math.abs(g.j[k] - prev.j[k]);
        // край ступени — пандус 150 мм на 100 мм: колено обязано согнуться быстро, но без скачка в момент касания
        assert.ok(d < 0.06, `шаг ${stride}, z ${z}: ${k} прыгнул на ${d.toFixed(3)} рад`);
      }
      prev = g;
    }
  }
});

test("рука, упёршаяся в пол, подгибается, а не проходит сквозь него; корпус не подбрасывает", () => {
  // лежит на спине, руки вытянуты вниз сквозь пол
  const p = pose([0, 110 + 100, 100], { armL: -1.6, armR: -1.6, spreadL: -1.2, spreadR: 1.2 }, Math.PI / 2, 0, 0);
  p.twist = Math.PI;
  const g = onGround(p, [0, 0, 0], 0, flat);
  const m = pts(g);
  for (const n of ["handL", "handR", "elbowL", "elbowR"]) {
    const { w, r } = m.get(n)!;
    assert.ok(w[1] - r > -2, `${n} в полу на ${(r - w[1]).toFixed(1)} мм`);
  }
  assert.ok(g.root[1] - p.root[1] < 30, `корпус подняло на ${(g.root[1] - p.root[1]).toFixed(0)} мм`);
});

test("стоящий на полу без ступеней не меняется: опора не трогает нормальную позу", () => {
  const p = standPose(0, false);
  const g = onGround(p, [0, 0, 0], 0, flat, 0);
  assert.equal(g.root[1], HIP_Y);
  for (const k of Object.keys(p.j) as (keyof typeof p.j)[]) assert.ok(Math.abs(g.j[k] - p.j[k]) < 1e-9, k);
});
