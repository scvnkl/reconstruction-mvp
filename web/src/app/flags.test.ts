import assert from "node:assert/strict";
import { test } from "node:test";
import { CN_BIG, CN_SMALL, FLAG_H, FLAG_W, US_CANTON, cnStars, euStars, starPoints, usStars } from "./flags.ts";

const near = (a: number, b: number, eps = 1e-9) => Math.abs(a - b) < eps;

test("звезда: 10 вершин, первая — в заданную сторону, внешние на радиусе", () => {
  const s = starPoints(10, 10, 2);
  assert.equal(s.length, 10);
  assert.ok(near(s[0][0], 10) && near(s[0][1], 8)); // остриём вверх
  for (let i = 0; i < 10; i += 2) assert.ok(near(Math.hypot(s[i][0] - 10, s[i][1] - 10), 2));
});

test("ЕС: 12 звёзд по кругу в треть высоты флага", () => {
  const stars = euStars();
  assert.equal(stars.length, 12);
  for (const s of stars) {
    const cx = s.reduce((a, p) => a + p[0], 0) / 10;
    const cy = s.reduce((a, p) => a + p[1], 0) / 10;
    assert.ok(near(Math.hypot(cx - FLAG_W / 2, cy - FLAG_H / 2), FLAG_H / 3, 0.3));
  }
});

test("КНР: малые звёзды смотрят остриём на большую", () => {
  const [, ...small] = cnStars();
  assert.equal(small.length, 4);
  small.forEach((s, i) => {
    const [x, y] = CN_SMALL[i];
    const tip = s[0];
    // острие ближе к центру большой звезды, чем центр малой: на 1 (радиус малой)
    assert.ok(near(Math.hypot(CN_BIG[0] - x, CN_BIG[1] - y) - Math.hypot(CN_BIG[0] - tip[0], CN_BIG[1] - tip[1]), 1, 1e-6));
  });
});

test("США: 50 звёзд, все внутри крыжа", () => {
  const stars = usStars();
  assert.equal(stars.length, 50);
  for (const [x, y] of stars) assert.ok(x > 0 && x < US_CANTON[0] && y > 0 && y < US_CANTON[1]);
});
