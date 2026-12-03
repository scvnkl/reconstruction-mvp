import assert from "node:assert/strict";
import { test } from "node:test";
import { establishing, flightMs, shotAt, type Shot } from "./cinema.ts";

const a: Shot = { eye: [0, 2, 0], target: [1, 0, 1] };
const b: Shot = { eye: [5, 2, 4], target: [3, 1, 2] };

test("перелёт начинается и заканчивается точно в кадрах", () => {
  assert.deepEqual(shotAt(a, b, 0), a);
  const end = shotAt(a, b, 1);
  end.eye.forEach((v, i) => assert.ok(Math.abs(v - b.eye[i]) < 1e-9));
  end.target.forEach((v, i) => assert.ok(Math.abs(v - b.target[i]) < 1e-9));
});

test("в середине камера поднимается по дуге, а не идёт по прямой", () => {
  const mid = shotAt(a, b, 0.5);
  assert.ok(mid.eye[1] > 2.5, `высота ${mid.eye[1]}`);
});

test("длительность растёт с расстоянием и ограничена", () => {
  assert.equal(flightMs(a, a), 1000);
  assert.ok(flightMs(a, b) > 1000 && flightMs(a, b) <= 2400);
  assert.equal(flightMs(a, { eye: [90, 0, 90], target: [0, 0, 0] }), 2400);
});

test("общий план выше и дальше обзорного", () => {
  const o: Shot = { eye: [6, 4, 3], target: [3, 0.5, 2] };
  const e = establishing(o);
  assert.ok(e.eye[1] > o.eye[1]);
  assert.ok(Math.hypot(e.eye[0] - 3, e.eye[2] - 2) > Math.hypot(3, 1));
});
