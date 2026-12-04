// Переходы «Посмотреть на плане» и «Открыть в сцене» берут только то, что есть в деле.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { canOpenInScene, canShowOnPlan, claimTargets, isZone, mainTarget } from "./basis.ts";

const lab = JSON.parse(readFileSync(new URL("../../../cases/lab-305/case.json", import.meta.url), "utf-8"));
const stairs = JSON.parse(readFileSync(new URL("../../../cases/stairs-02/case.json", import.meta.url), "utf-8"));
const hyps = JSON.parse(readFileSync(new URL("../../../cases/lab-305/fixtures/hypotheses.json", import.meta.url), "utf-8"));
const pred = (h: string, p: string) => hyps.hypotheses.find((x: { id: string }) => x.id === h).predictions.find((x: { id: string }) => x.id === p);

test("H2, капли на полу: узор и две зоны, времени нет", () => {
  const t = claimTargets(lab, pred("H2", "H2p2").claim);
  assert.deepEqual(t.ids, ["pat_floor_drips"]);
  assert.deepEqual(t.zones, ["lab_desk", "lab_ladder"]);
  assert.equal(t.t, null, "время не выдумываем");
  assert.equal(mainTarget(t), "pat_floor_drips");
  assert.ok(canShowOnPlan(t) && canOpenInScene(t));
});

test("H2, проба со штатива: метка пробы на месте предмета", () => {
  const t = claimTargets(lab, pred("H2", "H2p3").claim);
  assert.deepEqual(t.ids, ["smp_stand"]);
  assert.deepEqual(t.zones, []);
});

test("H2, Белов в здании: зоны на плане нет, есть только отрезок времени", () => {
  const t = claimTargets(lab, pred("H2", "H2p4").claim);
  assert.deepEqual(t.ids, [], "человек без точки на плане не показывается");
  assert.deepEqual(t.zones, [], "здание целиком — не зона на плане помещения");
  assert.equal(t.t, 7200);
  assert.deepEqual(t.span, [7200, 9000]);
  assert.equal(canShowOnPlan(t), false, "«Посмотреть на плане» не предлагаем");
  assert.equal(canOpenInScene(t), true, "в сцену — к началу отрезка");
});

test("H3, проход через окно: проём на плане", () => {
  const t = claimTargets(lab, pred("H3", "H3p2").claim);
  assert.deepEqual(t.ids, ["window_tilt"]);
});

test("зона — только свой прямоугольник и не вся комната", () => {
  assert.equal(isZone(lab, "lab_desk"), true);
  assert.equal(isZone(lab, "lab"), false, "вся лаборатория");
  assert.equal(isZone(lab, "lobby"), false, "проходная вне помещения");
});

test("лестница: утверждение без мест и времени никуда не ведёт", () => {
  const t = claimTargets(stairs, { kind: "no_entry", checkpointId: "nobody", from: 0, to: 60 } as never);
  assert.equal(canShowOnPlan(t), false);
  assert.equal(t.t, 0);
});

test("экспертиза открывается из материала, к которому она привязана", async () => {
  const { expertTargets } = await import("./basis.ts");
  assert.deepEqual(expertTargets(lab, "mug"), ["smp_mug"], "кружка → смыв с кружки");
  assert.deepEqual(expertTargets(lab, "src_lab_gcms"), ["smp_mug"], "ГХ-МС → проба");
  assert.deepEqual(expertTargets(lab, "src_photo_wall"), ["pat_wall_impact"], "фото брызг → узор");
  assert.deepEqual(expertTargets(lab, "src_stmt_belov"), [], "показание — без экспертизы");
});
