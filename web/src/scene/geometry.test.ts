// Проверки чистой геометрии сцены: node --test src/scene/geometry.test.ts (типы снимает сам node).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { observationsNear, placeCenter, positionOf, evidenceMarkers } from "./caseGeometry.ts";
import { align, applySimilarity } from "./umeyama.ts";
import { clockAt, ru } from "./units.ts";
import { ghostPosition, versionWaypoints } from "./versions.ts";

const lab = JSON.parse(readFileSync(new URL("../../../cases/lab-305/case.json", import.meta.url), "utf-8"));
const hyps = JSON.parse(readFileSync(new URL("../../../cases/lab-305/fixtures/hypotheses.json", import.meta.url), "utf-8"));

function rotY(deg: number, p: number[]) {
  const a = (deg * Math.PI) / 180;
  return [Math.cos(a) * p[0] + Math.sin(a) * p[2], p[1], -Math.sin(a) * p[0] + Math.cos(a) * p[2]];
}

test("совмещение восстанавливает масштаб, поворот и сдвиг: скан в метрах, повёрнут на 37°", () => {
  const room = [[0, 0, 0], [6000, 0, 0], [6000, 0, 4000], [0, 2800, 4000]];
  const pairs = room.map((r, i) => {
    const q = rotY(37, r.map((v) => v / 1000));
    return { id: `c${i}`, roomMm: r, scan: [q[0] + 1.5, q[1] - 0.2, q[2] + 3] };
  });
  const a = align(pairs);
  assert.ok(Math.abs(a.scale - 1000) < 1e-6, String(a.scale));
  assert.ok(a.maxMm < 1e-6, String(a.maxMm));
  const p = applySimilarity(a, pairs[2].scan);
  assert.ok(Math.abs(p[0] - 6000) < 1e-6 && Math.abs(p[2] - 4000) < 1e-6);
});

test("совмещение по трём точкам в одной плоскости и с шумом показывает остаточную ошибку", () => {
  const room = [[0, 0, 0], [6000, 0, 0], [0, 0, 4000]];
  const pairs = room.map((r, i) => ({ id: `c${i}`, roomMm: r, scan: rotY(-90, r).map((v, j) => v + (i === 1 && j === 0 ? 15 : 0)) }));
  const a = align(pairs);
  assert.ok(Math.abs(a.scale - 1) < 0.01);
  assert.ok(a.maxMm > 1 && a.maxMm < 20, String(a.maxMm));
  assert.equal(a.residualsMm.length, 3);
  assert.throws(() => align(pairs.slice(0, 2)));
});

test("зоны вне комнаты не получают позиции, зоны комнаты — центр прямоугольника", () => {
  assert.deepEqual(placeCenter(lab, "lab_desk"), [700, 0, 1700]);
  assert.equal(placeCenter(lab, "lobby"), null);
  assert.equal(placeCenter(lab, "corridor3"), null);
  assert.deepEqual(positionOf(lab, "smp_mug"), [5700, 900, 1200]);   // образец — на предмете
  assert.ok(evidenceMarkers(lab).some((m) => m.id === "pat_wall_impact" && m.kind === "pattern"));
});

test("положения людей только в окрестности ±120 с, вне сцены — без позиции", () => {
  const near = observationsNear(lab, 7560);
  assert.deepEqual(near.map((n) => n.obs.id).sort(), ["obs_belov_in_2005", "obs_unknown_2007"]);
  assert.ok(near.every((n) => n.positionMm === null));
  assert.equal(observationsNear(lab, 7800).find((n) => n.obs.id === "obs_lebedev_2012")?.positionMm?.[0], 700);
  assert.deepEqual(observationsNear(lab, null), []);
  assert.deepEqual(observationsNear(lab, 4000), []);
});

test("призрак версии H2: удар у стола на высоте сидящего, путь к стремянке", () => {
  const h2 = hyps.hypotheses.find((h: { id: string }) => h.id === "H2");
  const path = versionWaypoints(lab, h2);
  assert.equal(path.length, 2);
  assert.deepEqual(path[0].positionMm, [700, 0, 1700]);
  assert.deepEqual(path[0].heightMm, [900, 1400]);
  assert.deepEqual(path[1].positionMm, [4200, 0, 950]);
  assert.deepEqual(ghostPosition(path, null)?.positionMm, [700, 0, 1700]);
  const h3 = hyps.hypotheses.find((h: { id: string }) => h.id === "H3");
  assert.ok(versionWaypoints(lab, h3)[0].note.startsWith("через"));       // вход через окно
  const h1 = hyps.hypotheses.find((h: { id: string }) => h.id === "H1");
  assert.equal(versionWaypoints(lab, h1).length, 1);                        // drip expect=false пути не даёт
});

test("часы и подписи", () => {
  assert.equal(clockAt("18:00:00", 7500), "20:05");
  assert.equal(clockAt("23:30", 3600), "00:30");
  assert.equal(ru(1.1331), "1,13");
});
