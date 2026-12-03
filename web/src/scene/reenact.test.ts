// Реконструкция события версии: node --test src/scene/reenact.test.ts. Оба учебных дела, все версии.
// Главное — голова в момент удара там, откуда летели брызги, а конец события совпадает с тем, как человека нашли.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { buildNav, isFree } from "./navigation.ts";
import { figuresAt } from "./people.ts";
import { reenact, reenactAt } from "./reenact.ts";
import type { Vec3 } from "./units.ts";

const read = (p: string) => JSON.parse(readFileSync(new URL(`../../../cases/${p}`, import.meta.url), "utf-8"));
const lab = read("lab-305/case.json");
const stairs = read("stairs-02/case.json");
const labNav = buildNav(lab);
const stairsNav = buildNav(stairs);
const hyp = (p: string, id: string) => read(p).hypotheses.find((h: { id: string }) => h.id === id);
// точки происхождения, как их даёт расчёт эксперта (в зоне стола — для лаборатории, на пролёте — для лестницы)
const labOrigin: Record<string, Vec3> = { pat_wall_impact: [750, 1150, 1650] };
const stairsOrigin: Record<string, Vec3> = { pat_step_wall: [700, 1300, 3500] };

const dist = (a: readonly number[], b: readonly number[]) => Math.hypot(a[0] - b[0], a[2] - b[2]);
/** Голова фигуры: лежит — 850 мм от таза по heading; сидит — по наклону корпуса. */
function headOf(f: { pose: string; positionMm: Vec3; heading: number; lean?: number }): Vec3 {
  const [x, y, z] = f.positionMm;
  if (f.pose === "lying") return [x + Math.sin(f.heading) * 850, y, z + Math.cos(f.heading) * 850];
  const l = f.lean ?? 0;
  return [x + Math.sin(f.heading) * Math.sin(l) * 750, y + 70 + Math.cos(l) * 750, z + Math.cos(f.heading) * Math.sin(l) * 750];
}

test("лаборатория H2: удар сидящему у стола — голова в точке брызг, потом тащат к стремянке", () => {
  const h = hyp("lab-305/fixtures/hypotheses.json", "H2");
  const r = reenact(lab, labNav, h, labOrigin)!;
  assert.equal(r.kind, "strike");
  assert.match(r.summary, /Белов/);
  assert.match(r.summary, /в точке из расчёта брызг/);
  // перед ударом сидит, голова — в точке происхождения (±50 мм по всем осям)
  const before = reenactAt(r, labNav, r.impactT - 0.2, h.title);
  const v = before.find((f) => f.objectId === "lebedev")!;
  const a = before.find((f) => f.objectId === "belov")!;
  assert.equal(v.pose, "sitting");
  const head = headOf(v);
  assert.ok(dist(head, labOrigin.pat_wall_impact) < 50 && Math.abs(head[1] - 1150) < 50, `голова ${head.map(Math.round)}`);
  // нападающий — с орудием, замахивается, стоит сзади (за спиной сидящего)
  assert.equal(a.action?.kind, "strike");
  assert.equal(a.weapon, true);
  const back = Math.sin(v.heading) * (a.positionMm[0] - v.positionMm[0]) + Math.cos(v.heading) * (a.positionMm[2] - v.positionMm[2]);
  assert.ok(back < 0, "нападающий за спиной");
  // капли от волочения есть, и всё движение — внутри замедленных отрезков плеера
  assert.ok(r.trail.length >= 3);
  const lie = r.actors[0].segments.at(-1)!;
  assert.equal(lie.kind, "lie");
  assert.ok(r.spans.some(([s, e]) => s <= r.impactT && r.impactT <= e));
  assert.ok(r.spans.some(([s, e]) => s <= lie.from && lie.from <= e + 0.01), "волочение тоже замедлено");
  // конец — так же, как его нашли в 21:20 (то же наблюдение с теми же точками брызг)
  const found = figuresAt(lab, labNav, 12000, [], labOrigin).find((f) => f.objectId === "lebedev")!;
  assert.ok(dist(lie.pos, found.positionMm) < 1, `лежит ${lie.pos.map(Math.round)}, найден ${found.positionMm.map(Math.round)}`);
  assert.ok(Math.abs(lie.heading - found.heading) < 1e-6);
  // во время волочения нападающий у головы и идёт спиной вперёд
  const drag = r.actors[1].segments.find((s) => s.kind === "drag")!;
  const mid = reenactAt(r, labNav, (drag.from + drag.to) / 2, h.title);
  assert.equal(mid.find((f) => f.objectId === "lebedev")!.action?.kind, "dragged");
  assert.equal(mid.find((f) => f.objectId === "belov")!.action?.kind, "drag");
});

test("лаборатория H3: посторонний входит от окна; H1: падение без второго человека", () => {
  const r3 = reenact(lab, labNav, hyp("lab-305/fixtures/hypotheses.json", "H3"), labOrigin)!;
  assert.equal(r3.kind, "strike");
  const att = r3.actors.find((x) => x.role === "attacker")!;
  assert.equal(att.objectId, null);
  assert.equal(att.name, "неизвестный");
  assert.ok(att.segments[0].pos[2] < 600, "начинает путь у окна (северная стена)");
  const r1 = reenact(lab, labNav, hyp("lab-305/fixtures/hypotheses.json", "H1"), labOrigin)!;
  assert.equal(r1.kind, "fall");
  assert.equal(r1.actors.length, 1);
  // голова лежащего — в точке удара по версии (у стремянки, низко)
  const after = reenactAt(r1, labNav, r1.impactT + 5, "H1")[0];
  assert.equal(after.pose, "lying");
  assert.ok(dist(headOf(after), r1.head) < 5);
  assert.ok(isFree(labNav, after.positionMm[0], after.positionMm[2]));
  // кадр падения: поворот вокруг ступней, ход растёт
  const falling = reenactAt(r1, labNav, r1.impactT - 0.3, "H1")[0];
  assert.equal(falling.action?.kind, "fall_back");
});

test("лестница H2: Ким толкает в спину на площадке, Громов падает лицом вниз и скатывается туда, где его нашли", () => {
  const h = hyp("stairs-02/fixtures/hypotheses.json", "H2");
  const r = reenact(stairs, stairsNav, h, stairsOrigin)!;
  assert.equal(r.kind, "push");
  assert.equal(Math.round(r.impactT), 3120);
  const push = reenactAt(r, stairsNav, r.impactT - 0.8, h.title);
  const kim = push.find((f) => f.objectId === "kim")!;
  const gromov = push.find((f) => f.objectId === "gromov")!;
  assert.equal(kim.action?.kind, "push");
  // Ким сзади: Громов смотрит от него
  const behind = Math.sin(gromov.heading) * (kim.positionMm[0] - gromov.positionMm[0]) + Math.cos(gromov.heading) * (kim.positionMm[2] - gromov.positionMm[2]);
  assert.ok(behind < -300, `Ким не за спиной (${Math.round(behind)})`);
  // в момент удара голова на пролёте — в точке брызг, тело ничком
  const hit = reenactAt(r, stairsNav, r.impactT + 0.2, h.title).find((f) => f.objectId === "gromov")!;
  assert.equal(hit.pose, "lying");
  assert.equal(hit.prone, true);
  assert.ok(dist(headOf(hit), stairsOrigin.pat_step_wall) < 5);
  // дальше скатывается по маршу и лежит, как в наблюдении 16:55
  const slide = r.actors[0].segments.find((s) => s.kind === "slide");
  assert.ok(slide, "скатывается");
  const end = r.actors[0].segments.at(-1)!;
  const found = figuresAt(stairs, stairsNav, 3300, [], stairsOrigin).find((f) => f.objectId === "gromov")!;
  assert.ok(dist(end.pos, found.positionMm) < 1);
  assert.equal(end.pos[1], 0);
  assert.ok(r.trail.length > 0 && r.pool!.at[1] === 0);
});

test("лестница H1: оступился сам — один человек, Ким в версии не участвует", () => {
  const r = reenact(stairs, stairsNav, hyp("stairs-02/fixtures/hypotheses.json", "H1"), stairsOrigin)!;
  assert.equal(r.kind, "fall");
  assert.equal(r.actors.length, 1);
  const lying = reenactAt(r, stairsNav, r.impactT + 1, "H1")[0];
  assert.ok(dist(headOf(lying), r.head) < 5);
  // сначала спускается с площадки — по маршу, медленнее, чем по полу
  const walk = r.actors[0].segments.find((s) => s.kind === "walk")!;
  assert.ok(walk.to - walk.from > 3);
});
