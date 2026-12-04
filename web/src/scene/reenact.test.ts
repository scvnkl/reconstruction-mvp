// Реконструкция события версии по плану физики сервера: node --test src/scene/reenact.test.ts.
// Оба учебных дела, все версии. План (cases/*/fixtures/physics.json) — то же, что отдаёт GET /api/cases/{id}/physics;
// точки происхождения брызг — из его фактов (расчёт эксперта), не из truth/.
// Главное: у падения есть причина (шёл и оступился, толкнули, сорвался со стремянки), голова в момент удара —
// там, откуда летели брызги, тело не проходит сквозь пол и ступени, движения без телепортов,
// конец события — так, как человека нашли.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { bodyPoints, figurePose, headOf, penetration, toWorld } from "./body.ts";
import { buildNav, heightAt, isFree, type NavGrid } from "./navigation.ts";
import { figuresAt, type Figure } from "./people.ts";
import { propsAt, reenact, reenactAt, type Reenactment } from "./reenact.ts";
import type { Vec3 } from "./units.ts";

const read = (p: string) => JSON.parse(readFileSync(new URL(`../../../cases/${p}`, import.meta.url), "utf-8"));

function load(caseId: string) {
  const c = read(`${caseId}/case.json`);
  const g = buildNav(c);
  const phys = read(`${caseId}/fixtures/physics.json`);
  const origins: Record<string, Vec3> = Object.fromEntries(phys.facts.map((f: { patternId: string; headMm: Vec3 }) => [f.patternId, f.headMm]));
  const hyps = read(`${caseId}/fixtures/hypotheses.json`).hypotheses;
  const version = (id: string) => {
    const h = hyps.find((x: { id: string }) => x.id === id);
    const plan = phys.plans.find((p: { hypothesisId: string }) => p.hypothesisId === id);
    return { h, plan, r: reenact(c, g, h, origins, plan)! };
  };
  return { c, g, origins, hyps, version };
}
const lab = load("lab-305");
const stairs = load("stairs-02");

const dist = (a: readonly number[], b: readonly number[]) => Math.hypot(a[0] - b[0], a[2] - b[2]);
const dist3 = (a: readonly number[], b: readonly number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
/** Голова фигуры по её суставной позе. */
const headW = (f: Figure) => headOf(figurePose(f), f.positionMm, f.heading);
const who = (fs: Figure[], id: string | null) => fs.find((f) => f.objectId === id)!;
/** Как человека нашли: фигура наблюдения в момент t (те же точки брызг). */
const found = (l: typeof lab, t: number, id: string) => figuresAt(l.c, l.g, t, [], l.origins).find((f) => f.objectId === id)!;

/** Пройти всё событие кадрами dt: f(кадр, t от удара). */
function scan(r: Reenactment, g: NavGrid, dt: number, f: (fs: Figure[], t: number) => void) {
  const t0 = Math.min(...r.spans.map((s) => s[0])) - 0.5;
  const t1 = Math.max(...r.spans.map((s) => s[1])) + 0.5;
  for (let t = t0; t <= t1; t += dt) f(reenactAt(r, g, t, "версия"), t - r.impactT);
}

test("без плана физики сервера версия не разыгрывается", () => {
  const { h } = lab.version("H1");
  assert.equal(reenact(lab.c, lab.g, h, lab.origins, null), null);
});

test("лаборатория H1: сорвался со стремянки — стремянка есть и опрокидывается, падает с неё, а не стоя", () => {
  const { r, plan } = lab.version("H1");
  assert.equal(r.mechanism, "fall_from_height");
  assert.equal(r.actors.length, 1, "второго человека в версии нет");
  assert.equal(r.props.length, 1);
  const ladder = r.props[0];
  assert.equal(ladder.kind, "ladder");
  // до потери равновесия стоит, после — опрокидывается и лежит
  assert.equal(propsAt(r, ladder.tipFrom - 0.1)[0].angle, 0);
  assert.ok(Math.abs(propsAt(r, ladder.tipTo + 0.1)[0].angle - Math.PI / 2) < 1e-9);
  // падение начинается на стремянке: в первой фазе ступни выше пола на высоту опоры
  const fall = r.actors[0].segments.find((s) => s.kind === "fall")!;
  assert.ok(dist(fall.pos, ladder.base) < 700, "встал у стремянки");
  const reachEnd = plan.phases[0].durationS + plan.phases[1].durationS;
  const onLadder = who(reenactAt(r, lab.g, fall.from + reachEnd - 0.05, "H1"), "lebedev");
  const feet = bodyPoints(figurePose(onLadder)).filter((b) => /toe|heel/.test(b.name)).map((b) => toWorld(b.p, onLadder.positionMm, onLadder.heading)[1]);
  assert.ok(Math.min(...feet) > plan.supportMm - 100, `ступни на ${Math.round(Math.min(...feet))} мм, опора ${plan.supportMm}`);
  // перед ударом — фаза падения, после — лежит так, как нашли
  assert.equal(who(reenactAt(r, lab.g, r.impactT - 0.3, "H1"), "lebedev").action?.kind, "fall");
  const after = who(reenactAt(r, lab.g, r.impactT + 2, "H1"), "lebedev");
  assert.equal(after.pose, "lying");
  const seen = found(lab, 12000, "lebedev");
  assert.ok(dist3(headW(after), headW(seen)) < 30, `голова ${headW(after).map(Math.round)}, найден ${headW(seen).map(Math.round)}`);
  assert.ok(isFree(lab.g, after.positionMm[0], after.positionMm[2]));
});

test("лаборатория H2: два удара сидящему — голова в точке брызг, стаскивают вбок со стула и тащат к стремянке", () => {
  const { r, plan, h } = lab.version("H2");
  assert.equal(r.kind, "strike");
  assert.equal(plan.blows, 2);
  assert.match(r.summary, /Белов/);
  assert.match(r.summary, /ударов: 2/);
  assert.match(r.summary, /в точке из расчёта брызг/);
  // перед последним ударом сидит, голова — в точке происхождения (±50 мм по всем осям)
  const before = reenactAt(r, lab.g, r.impactT - 0.2, h.title);
  const v = who(before, "lebedev");
  const a = who(before, "belov");
  assert.equal(v.pose, "sitting");
  assert.ok(dist3(headW(v), lab.origins.pat_wall_impact) < 50, `голова ${headW(v).map(Math.round)}`);
  // нападающий — с орудием, замахивается, стоит за спиной сидящего
  assert.equal(a.action?.kind, "strike");
  assert.equal(a.weapon, true);
  const back = Math.sin(v.heading) * (a.positionMm[0] - v.positionMm[0]) + Math.cos(v.heading) * (a.positionMm[2] - v.positionMm[2]);
  assert.ok(back < 0, "нападающий за спиной");
  // со стула стаскивают вбок (спинка стула сзади), потом тащат за плечи
  const vs = r.actors[0].segments.map((s) => s.kind);
  assert.deepEqual(vs.slice(vs.indexOf("struck")), ["struck", "sit", "pulled", "dragged", "lie"]);
  const pulled = r.actors[0].segments.find((s) => s.kind === "pulled")!;
  assert.ok(pulled.side === 1 || pulled.side === -1);
  const drag = r.actors[1].segments.filter((s) => s.kind === "drag").at(-1)!;
  const mid = reenactAt(r, lab.g, (drag.from + drag.to) / 2, h.title);
  assert.equal(who(mid, "lebedev").action?.kind, "dragged");
  assert.equal(who(mid, "belov").action?.kind, "drag");
  // тащит у головы: голова тела ближе к тащащему, чем таз
  const body = who(mid, "lebedev");
  const puller = who(mid, "belov");
  assert.ok(dist(headW(body), puller.positionMm) < dist(body.positionMm, puller.positionMm));
  // капли от волочения есть, и всё движение — внутри замедленных отрезков плеера
  assert.ok(r.trail.length >= 3);
  const lie = r.actors[0].segments.at(-1)!;
  assert.ok(r.spans.some(([s, e]) => s <= r.impactT && r.impactT <= e));
  assert.ok(r.spans.some(([s, e]) => s <= lie.from && lie.from <= e + 0.01), "волочение тоже замедлено");
  // конец — так же, как его нашли (то же наблюдение с теми же точками брызг)
  const seen = found(lab, 12000, "lebedev");
  assert.ok(dist(lie.pos, seen.positionMm) < 1, `лежит ${lie.pos.map(Math.round)}, найден ${seen.positionMm.map(Math.round)}`);
  assert.ok(Math.abs(lie.heading - seen.heading) < 1e-6);
});

test("лаборатория H3: посторонний входит от окна и бьёт сидящего", () => {
  const { r } = lab.version("H3");
  assert.equal(r.kind, "strike");
  const att = r.actors.find((x) => x.role === "attacker")!;
  assert.equal(att.objectId, null);
  assert.equal(att.name, "неизвестный");
  assert.ok(att.segments[0].pos[2] < 600, "начинает путь у окна (северная стена)");
  const v = who(reenactAt(r, lab.g, r.impactT - 0.2, "H3"), "lebedev");
  assert.ok(dist3(headW(v), lab.origins.pat_wall_impact) < 50);
});

test("лестница H1: оступился на ходу — спускается и падает с шага, голова бьётся там, откуда брызги", () => {
  const { r, plan } = stairs.version("H1");
  assert.equal(r.mechanism, "misstep");
  assert.equal(r.actors.length, 1, "Ким в версии не участвует");
  // падение начинается прямо с ходьбы — не стоя на месте
  const segs = r.actors[0].segments;
  const fi = segs.findIndex((s) => s.kind === "fall");
  assert.equal(segs[fi - 1].kind, "walk");
  assert.ok(Math.abs(segs[fi - 1].to - segs[fi].from) < 1e-9);
  assert.ok(segs[fi - 1].to - segs[fi - 1].from > 3, "спуск по маршу — медленнее, чем по полу");
  // голова в момент удара — в точке из расчёта брызг (план берёт её из улик)
  assert.equal(plan.headFromEvidence, true);
  const hit = who(reenactAt(r, stairs.g, r.impactT, "H1"), "gromov");
  assert.ok(dist3(headW(hit), stairs.origins.pat_step_wall) < 60, `голова ${headW(hit).map(Math.round)}`);
});

test("лестница H2: Ким толкает в спину, Громов летит вниз и скатывается туда, где его нашли", () => {
  const { r, h } = stairs.version("H2");
  assert.equal(r.kind, "push");
  assert.equal(r.mechanism, "push");
  const fall = r.actors[0].segments.find((s) => s.kind === "fall")!;
  // толчок — до падения и внутри его начала: падает от толчка, а не сам
  const push = r.actors[1].segments.find((s) => s.kind === "push")!;
  assert.ok(push.from < fall.from && push.to > fall.from);
  const at = reenactAt(r, stairs.g, (push.from + fall.from) / 2, h.title);
  const kim = who(at, "kim");
  const gromov = who(at, "gromov");
  assert.equal(kim.action?.kind, "push");
  const behind = Math.sin(gromov.heading) * (kim.positionMm[0] - gromov.positionMm[0]) + Math.cos(gromov.heading) * (kim.positionMm[2] - gromov.positionMm[2]);
  assert.ok(behind < -200, `Ким не за спиной (${Math.round(behind)})`);
  // дальше скатывается по маршу и лежит, как в наблюдении 16:55
  assert.ok(r.actors[0].segments.some((s) => s.kind === "slide"), "скатывается");
  const end = r.actors[0].segments.at(-1)!;
  const seen = found(stairs, 3300, "gromov");
  assert.ok(dist(end.pos, seen.positionMm) < 1);
  assert.equal(end.pos[1], 0);
  assert.ok(r.trail.length > 0 && r.pool!.at[1] === 0);
});

// ---------------------------------------------------------------------------
// Физика всех версий: опора, непрерывность, скорость удара
// ---------------------------------------------------------------------------

const ALL = [...["H1", "H2", "H3"].map((id) => ({ l: lab, id })), ...["H1", "H2"].map((id) => ({ l: stairs, id }))];

for (const { l, id } of ALL) {
  const name = `${l === lab ? "лаборатория" : "лестница"} ${id}`;

  test(`${name}: тело не уходит под пол и ступени (кадры по 0,02 с)`, () => {
    const { r } = l.version(id);
    let worst = { d: -Infinity, at: "" };
    scan(r, l.g, 0.02, (fs, t) => {
      for (const f of fs) {
        const p = penetration(figurePose(f), f.positionMm, f.heading, (x, z) => heightAt(l.g, x, z));
        if (p.depth > worst.d) worst = { d: p.depth, at: `${f.name} ${p.part} t${t >= 0 ? "+" : ""}${t.toFixed(2)}` };
      }
    });
    assert.ok(worst.d <= 15, `глубже пола на ${worst.d.toFixed(0)} мм: ${worst.at}`);
  });

  test(`${name}: без телепортов — ни одна точка тела не прыгает быстрее 20 м/с между кадрами`, () => {
    const { r } = l.version(id);
    const prev = new Map<string, Map<string, Vec3>>();
    let worst = { v: 0, at: "" };
    const dt = 0.01;
    scan(r, l.g, dt, (fs, t) => {
      for (const f of fs) {
        const pts = new Map(bodyPoints(figurePose(f)).map((b) => [b.name, toWorld(b.p, f.positionMm, f.heading)] as const));
        const was = prev.get(f.key);
        if (was) for (const [n, w] of pts) {
          const q = was.get(n);
          if (!q) continue;
          const v = dist3(w, q) / dt / 1000;
          if (v > worst.v) worst = { v, at: `${f.name} ${n} t${t >= 0 ? "+" : ""}${t.toFixed(2)}` };
        }
        prev.set(f.key, pts);
      }
    });
    assert.ok(worst.v <= 20, `${worst.v.toFixed(1)} м/с: ${worst.at}`);
  });
}

test("скорость головы при ударе — как в расчёте сервера (±40 %)", () => {
  for (const { l, id } of [{ l: lab, id: "H1" }, { l: stairs, id: "H1" }, { l: stairs, id: "H2" }]) {
    const { r, plan } = l.version(id);
    const victim = r.actors[0].objectId;
    const h0 = headW(who(reenactAt(r, l.g, r.impactT - 0.03, id), victim));
    const h1 = headW(who(reenactAt(r, l.g, r.impactT - 0.01, id), victim));
    const v = dist3(h0, h1) / 0.02 / 1000;
    assert.ok(Math.abs(v - plan.headSpeedMs) <= 0.4 * plan.headSpeedMs, `${id}: ${v.toFixed(1)} м/с, сервер ${plan.headSpeedMs} м/с`);
  }
});

// --- версии ИИ (задание 16): ИИ часто не называет место удара и того, кто бил ---

test("версия без прогноза о брызгах разыгрывается по месту из плана сервера", () => {
  const { h, plan } = lab.version("H2");
  const quiet = { ...h, predictions: h.predictions.filter((p: { claim: { kind: string } }) => p.claim.kind !== "blood_origin") };
  const r = reenact(lab.c, lab.g, quiet, lab.origins, plan);
  assert.ok(r, "событие есть");
  assert.ok(r!.spans.length > 0 && r!.actors.length === 2);
});

test("удар без названного нападающего: бьёт «неизвестный», у плеера есть отрезок события", () => {
  const { h, plan } = lab.version("H3");
  const r = reenact(lab.c, lab.g, h, lab.origins, { ...plan, mechanism: "strike_lying", posture: "lying" })!;
  assert.ok(r.actors.some((a) => a.role === "attacker" && a.name === "неизвестный"), r.actors.map((a) => a.name).join(", "));
  assert.ok(r.spans.length > 0 && r.spans[0][0] < r.impactT && r.spans[0][1] > r.impactT);
});

test("механизм удара не по высоте головы — сцена бьёт в той позе, где была голова, а не сажает на пол", () => {
  const { h, plan } = lab.version("H3");
  const r = reenact(lab.c, lab.g, h, lab.origins, { ...plan, mechanism: "strike_standing" })!;
  assert.equal(r.mechanism, "strike_sitting"); // голова на высоте сидящего, стул рядом
});

test("план и сцена: у участника события версии есть короткое действие, у наблюдения — зона", () => {
  for (const l of [lab, stairs]) {
    for (const h of l.hyps) {
      const { r } = l.version(h.id);
      if (!r) continue;
      scan(r, l.g, 0.5, (fs) => {
        for (const f of fs) {
          assert.equal(f.kind, "version");
          assert.ok(f.doing && f.doing.length <= 40, `${h.id} ${f.name}: «${f.doing}» — короткая подпись для плана`);
          assert.ok(!f.doing.includes("по версии"), "подпись без хвоста «по версии …»: вид знания пишет план");
        }
      });
    }
  }
  // наблюдение «у рабочего стола»: точное место в зоне неизвестно — план показывает зону
  const seen = found(lab, 7920, "lebedev");
  assert.equal(seen.kind, "observed");
  assert.equal(seen.zone, "lab_desk");
  // лежит у стремянки: поза — из наблюдения, место — из расчёта брызг, зона — из наблюдения
  const lying = found(lab, 12000, "lebedev");
  assert.equal(lying.doing, "лежит");
  assert.equal(lying.zone, "lab_ladder");
});
