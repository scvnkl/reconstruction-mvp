import assert from "node:assert/strict";
import { test } from "node:test";
import { coveredArea, placeLabels, type Rect, shifted } from "./labelLayout.ts";

const box = (x: number, y: number, w: number, h: number): Rect => ({ x0: x, y0: y, x1: x + w, y1: y + h });
const stage = box(0, 0, 1366, 534);

test("подпись, которой ничего не мешает, остаётся над головой", () => {
  const s = placeLabels([box(600, 100, 120, 36)], [box(100, 100, 24, 24)], stage);
  assert.deepEqual(s, [{ dx: 0, dy: 0 }]);
});

test("две подписи людей рядом не ложатся друг на друга", () => {
  // событие H2 в лаборатории: Белов и Лебедев у стола, подписи почти в одном месте
  const base = [box(598, 110, 124, 46), box(606, 122, 120, 46)];
  const s = placeLabels(base, [], stage);
  const after = base.map((r, i) => shifted(r, s[i]));
  assert.equal(coveredArea(base, []) > 0, true);
  assert.equal(coveredArea(after, []), 0);
});

test("подпись уходит с номеров улик, а не закрывает их", () => {
  // номера 1, 4 и 8 внутри подписи — как на кадре события H2 в 3D
  const tags = [box(620, 108, 22, 22), box(642, 138, 22, 22), box(670, 138, 22, 22)];
  const base = [box(598, 110, 124, 46), box(606, 122, 120, 46)];
  const s = placeLabels(base, tags, stage);
  const after = base.map((r, i) => shifted(r, s[i]));
  assert.equal(coveredArea(after, tags), 0);
  // и не уходит за край поля
  for (const r of after) assert.ok(r.x0 >= 0 && r.y0 >= 0 && r.x1 <= stage.x1 && r.y1 <= stage.y1);
});

test("раскладка не зависит от порядка подписей во входе", () => {
  const tags = [box(620, 108, 22, 22)];
  const a = [box(598, 110, 124, 46), box(606, 122, 120, 46), box(900, 300, 100, 36)];
  const b = [a[2], a[0], a[1]];
  const sa = placeLabels(a, tags, stage);
  const sb = placeLabels(b, tags, stage);
  assert.deepEqual([sb[1], sb[2], sb[0]], sa);
});
