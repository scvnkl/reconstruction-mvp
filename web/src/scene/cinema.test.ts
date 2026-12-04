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

// --- «План → 3D» ---------------------------------------------------------------------------------------
import { FOV, nearZenith, planTop, tiltAt, tiltMs, untiltAt, type PlanFrame } from "./cinema.ts";

/** Куда точка пола (м) попадёт на экране вида сверху: доли поля (x — по ширине, y — по высоте). */
function project(s: Shot, aspect: number, p: [number, number]): [number, number] {
  const h = s.eye[1] - 0; // камера смотрит вниз, пол — y = 0
  const half = h * Math.tan(((s.fov ?? FOV) * Math.PI) / 360); // полвысоты поля на полу, м
  // верх кадра — к −Z, право — к +X
  return [0.5 + (p[0] - s.target[0]) / (2 * half * aspect), 0.5 + (p[1] - s.target[2]) / (2 * half)];
}

const lab = { width: 6000, height: 2800, depth: 4000 };
const stairs = { width: 2800, height: 4200, depth: 6000 };

test("вид сверху ложится на план: углы помещения там же, где стены плана", () => {
  // план держит пропорции комнаты: ширина на экране — из высоты
  const frame = (room: typeof lab, x: number, y: number, h: number, aspect: number): PlanFrame => ({ x, y, h, w: (h * room.width) / room.depth / aspect });
  for (const [room, f, aspect] of [
    [lab, frame(lab, 0.2, 0.12, 0.72, 1366 / 560), 1366 / 560],
    [stairs, frame(stairs, 0.4, 0.05, 0.86, 1366 / 560), 1366 / 560],
    [lab, frame(lab, 0.1, 0.3, 0.4, 1.2), 1.2],
  ] as [typeof lab, PlanFrame, number][]) {
    const s = planTop(room, f, aspect);
    const w = room.width / 1000;
    const d = room.depth / 1000;
    const [x0, y0] = project(s, aspect, [0, 0]);
    const [x1, y1] = project(s, aspect, [w, d]);
    assert.ok(Math.abs(x0 - f.x) < 0.01 && Math.abs(y0 - f.y) < 0.01, `левый верхний угол ${x0},${y0}`);
    assert.ok(Math.abs(x1 - (f.x + f.w)) < 0.01 && Math.abs(y1 - (f.y + f.h)) < 0.01, `правый нижний угол ${x1},${y1}`);
    // длинный объектив: верх стен не больше чем на 7 % крупнее пола
    assert.ok(s.eye[1] / (s.eye[1] - room.height / 1000) < 1.07, `высота камеры ${s.eye[1]}`);
    assert.ok(nearZenith(s));
    // «верх» кадра — к −Z: камера чуть южнее цели
    assert.ok(s.eye[2] > s.target[2]);
  }
});

test("наклон начинается в кадре сверху и кончается обычным кадром, масштаб без скачков", () => {
  const top = planTop(lab, { x: 0.2, y: 0.12, w: 0.6, h: 0.72 }, 2.4);
  const to: Shot = { eye: [9.6, 5.4, 4.6], target: [3, 0.56, 2] };
  const start = tiltAt(top, to, 0);
  start.eye.forEach((v, i) => assert.ok(Math.abs(v - top.eye[i]) < 1e-6));
  assert.ok(Math.abs((start.fov as number) - (top.fov as number)) < 1e-6);
  const end = tiltAt(top, to, 1);
  end.eye.forEach((v, i) => assert.ok(Math.abs(v - to.eye[i]) < 1e-6));
  assert.ok(Math.abs((end.fov as number) - FOV) < 1e-6);
  // видимая полувысота у цели меняется монотонно и маленькими шагами
  const vis = (s: Shot) => Math.hypot(s.eye[0] - s.target[0], s.eye[1] - s.target[1], s.eye[2] - s.target[2]) * Math.tan(((s.fov as number) * Math.PI) / 360);
  let prev = vis(start);
  const total = Math.abs(vis(end) - prev);
  for (let k = 1; k <= 60; k++) {
    const v = vis(tiltAt(top, to, k / 60));
    assert.ok(Math.abs(v - prev) <= total * 0.06 + 1e-9, `шаг ${k}`);
    prev = v;
  }
  // сначала наклон, потом облёт: на трети пути камера уже наклонена, а сторона почти та же
  const third = tiltAt(top, to, 0.3);
  const polar = Math.acos((third.eye[1] - third.target[1]) / Math.hypot(third.eye[0] - third.target[0], third.eye[1] - third.target[1], third.eye[2] - third.target[2]));
  assert.ok(polar > 0.25, `наклон ${polar}`);
  assert.ok(Math.abs(Math.atan2(third.eye[0] - third.target[0], third.eye[2] - third.target[2])) < 0.05);
  const ms = tiltMs(top, to);
  assert.ok(ms >= 1600 && ms <= 2800, `${ms}`);
});

test("обратный наклон «3D → План»: от обзора к кадру сверху, сначала облёт, потом подъём", () => {
  const top = planTop(lab, { x: 0.2, y: 0.12, w: 0.6, h: 0.72 }, 2.4);
  const from: Shot = { eye: [9.6, 5.4, 4.6], target: [3, 0.56, 2] };
  const start = untiltAt(from, top, 0);
  start.eye.forEach((v, i) => assert.ok(Math.abs(v - from.eye[i]) < 1e-6));
  assert.ok(Math.abs((start.fov as number) - FOV) < 1e-6);
  // в конце — ровно кадр сверху, совпадающий с планом
  const end = untiltAt(from, top, 1);
  end.eye.forEach((v, i) => assert.ok(Math.abs(v - top.eye[i]) < 1e-6));
  end.target.forEach((v, i) => assert.ok(Math.abs(v - top.target[i]) < 1e-6));
  assert.ok(Math.abs((end.fov as number) - (top.fov as number)) < 1e-6);
  // обратный порядок: на 70 % пути камера уже с южной стороны, но ещё наклонена
  const late = untiltAt(from, top, 0.7);
  const v = [late.eye[0] - late.target[0], late.eye[1] - late.target[1], late.eye[2] - late.target[2]];
  const polar = Math.acos(v[1] / Math.hypot(...v));
  assert.ok(Math.abs(Math.atan2(v[0], v[2])) < 0.05, "сторона уже южная");
  assert.ok(polar > 0.25, `ещё наклонена: ${polar}`);
  // путь — тот же, что у входа, только в обратную сторону
  for (const k of [0.1, 0.4, 0.8]) {
    const a = untiltAt(from, top, k);
    const b = tiltAt(top, from, 1 - k);
    a.eye.forEach((x, i) => assert.ok(Math.abs(x - b.eye[i]) < 1e-9));
  }
});
