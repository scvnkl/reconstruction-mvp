import assert from "node:assert/strict";
import { test } from "node:test";
import type { Case, Furniture } from "../types/generated";
import { buildNav } from "./navigation.ts";
import { corners, floorPolygon, insideBox, insideSpans, onFloor, svgTurn } from "./footprint.ts";

const sofa = (yawDeg: number): Furniture =>
  ({ id: "sofa", label: "диван", minMm: [1900, 0, 1950], maxMm: [3900, 850, 2850], yawDeg, color: null, scan: null, model: "sofa" }) as Furniture;

test("диван под углом 30°: углы и попадание точек считаются в его осях", () => {
  const f = sofa(30);
  const cs = corners(f);
  // центр на месте, длина стороны — 2 м и 0,9 м
  const cx = cs.reduce((s, p) => s + p[0], 0) / 4;
  const cz = cs.reduce((s, p) => s + p[1], 0) / 4;
  assert.ok(Math.abs(cx - 2900) < 1e-6 && Math.abs(cz - 2400) < 1e-6);
  assert.ok(Math.abs(Math.hypot(cs[1][0] - cs[0][0], cs[1][1] - cs[0][1]) - 2000) < 1e-6);
  // +30° (как rotation.y): ось x дивана смотрит вправо-вверх на плане
  assert.ok(cs[1][0] > cs[0][0] && cs[1][1] < cs[0][1]);
  // угол ровного ящика (1900, 1950) у повёрнутого — снаружи, точка на продолжении длинной оси — внутри
  assert.equal(insideBox(sofa(0), 1910, 1960), true);
  assert.equal(insideBox(f, 1910, 1960), false);
  assert.equal(insideBox(f, 2900 + Math.cos(Math.PI / 6) * 950, 2400 - Math.sin(Math.PI / 6) * 950), true);
  assert.equal(svgTurn(f), "rotate(-30 2900 2400)");
  assert.equal(svgTurn(sofa(0)), undefined);
});

const L = { roomMm: { width: 6000, height: 2700, depth: 4000 }, floorMm: [[0, 0], [6000, 0], [6000, 2200], [3500, 2200], [3500, 4000], [0, 4000]] };

test("Г-образный пол: вырезанный угол — не пол, у стен держим запас", () => {
  const poly = floorPolygon(L as unknown as Case);
  assert.equal(onFloor(poly, 1000, 3000), true);
  assert.equal(onFloor(poly, 5000, 3000), false);
  assert.equal(onFloor(poly, 3400, 3000, 200), false);
  assert.equal(onFloor(poly, 3200, 3000, 200), true);
  assert.deepEqual(insideSpans(poly, 5000, true), [[0, 2200]]);
  assert.deepEqual(insideSpans(poly, 3000, false), [[0, 3500]]);
  // без контура — прямоугольник комнаты
  assert.deepEqual(floorPolygon({ roomMm: L.roomMm, floorMm: null } as unknown as Case), [[0, 0], [6000, 0], [6000, 4000], [0, 4000]]);
});

test("навигация не пускает в вырезанный угол и обходит повёрнутую мебель", () => {
  const c = { ...L, furniture: [sofa(30)], objects: [] } as unknown as Case;
  const g = buildNav(c);
  const free = (x: number, z: number) => g.blocked[Math.floor(z / 100) * g.nx + Math.floor(x / 100)] === 0;
  assert.equal(free(5000, 3000), false);
  assert.equal(free(1000, 3000), true);
  assert.equal(free(2900, 2400), false);
  // угол ровного ящика у повёрнутого дивана — свободен, у ровного — занят
  assert.equal(free(2000, 1960), true);
  const flat = buildNav({ ...c, furniture: [sofa(0)] } as unknown as Case);
  assert.equal(flat.blocked[19 * flat.nx + 20], 1);
});
