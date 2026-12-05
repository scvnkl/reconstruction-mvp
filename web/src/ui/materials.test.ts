import { test } from "node:test";
import assert from "node:assert/strict";
import { fmtBytes, fmtWhen, insideFloor } from "./materials.ts";

test("размер файла по-русски", () => {
  assert.equal(fmtBytes(512), "512 Б");
  assert.equal(fmtBytes(2048), "2,0 КБ");
  assert.equal(fmtBytes(2_400_000), "2,3 МБ");
  assert.equal(fmtBytes(48 * 1024 * 1024), "48 МБ");
});

test("дата из файла без пересчёта поясов", () => {
  assert.equal(fmtWhen("2026-12-04T21:37:05+03:00"), "04.12.2026, 21:37:05, UTC+3");
  assert.equal(fmtWhen("2026-12-04T18:37:05Z"), "04.12.2026, 18:37:05, UTC");
  assert.equal(fmtWhen("2026-12-04T21:37:05"), "04.12.2026, 21:37:05, время камеры без пояса");
  assert.equal(fmtWhen("2026-12-04T21:37:05-05:30"), "04.12.2026, 21:37:05, UTC−5:30");
  assert.equal(fmtWhen("вчера вечером"), "вчера вечером");
});

test("точка на плане: внутри Г-образного пола, на стене, в вырезанном углу", () => {
  const l: [number, number][] = [[0, 0], [6000, 0], [6000, 2200], [3500, 2200], [3500, 4000], [0, 4000]];
  assert.equal(insideFloor(l, 1000, 1000), true);
  assert.equal(insideFloor(l, 6000, 1000), true, "на стене");
  assert.equal(insideFloor(l, 5000, 3500), false, "вырезанный угол");
  assert.equal(insideFloor(l, -10, 1000), false);
});
