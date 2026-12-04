import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { blankMatrix, blankRows } from "./blankMatrix.ts";

const lab = JSON.parse(readFileSync(new URL("../../../cases/lab-305/case.json", import.meta.url), "utf8"));

test("бланк считает материалы из дела", () => {
  const rows = blankRows(lab);
  assert.equal(rows.find((r) => r.what === "Брызги")!.count, lab.patterns.length);
  assert.equal(rows.find((r) => r.what === "Химия")!.count, lab.samples.length);
  assert.equal(rows.find((r) => r.what === "Время")!.count, lab.observations.length);
});

test("строки бланка одной ширины, клетки пустые", () => {
  const lines = blankMatrix(lab).split("\n");
  const width = new Set(lines.map((l) => l.length));
  assert.equal(width.size, 1, blankMatrix(lab));
  assert.ok(lines.some((l) => l.includes("H3")));
  assert.equal(lines.filter((l) => l.includes(" ? ")).length, blankRows(lab).length);
});

test("пустое дело: нули видны, падения нет", () => {
  const empty = { ...lab, patterns: [], samples: [], observations: [], statements: [] };
  assert.match(blankMatrix(empty), /Брызги · 0 узоров/);
  assert.match(blankMatrix(empty), /Химия · 0 проб/);
});
