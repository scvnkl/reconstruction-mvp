import { test } from "node:test";
import assert from "node:assert/strict";
import { approach, SMOOTH_MAX_S } from "./smoothTime.ts";

test("мелкий шаг перемотки сцена проходит плавно и приходит точно в цель", () => {
  let shown = 100;
  const seen: number[] = [];
  for (let i = 0; i < 60; i++) seen.push((shown = approach(shown, 101, 1 / 60)));
  assert.ok(seen[0] > 100 && seen[0] < 101, "первый кадр — между старым и новым моментом");
  assert.ok(seen.every((v, i) => i === 0 || v >= seen[i - 1]), "без отката назад");
  assert.equal(shown, 101);
});

test("большой прыжок — сразу в цель", () => {
  assert.equal(approach(0, SMOOTH_MAX_S + 1, 1 / 60), SMOOTH_MAX_S + 1);
});
