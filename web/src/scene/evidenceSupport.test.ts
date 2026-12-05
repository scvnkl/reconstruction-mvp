import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { Case } from "../types/generated";
import { evidenceMarkers } from "./caseGeometry.ts";
import { markerPlace, markerShape } from "./evidenceSupport.ts";

const load = (id: string) => JSON.parse(readFileSync(new URL(`../../../cases/${id}/case.json`, import.meta.url), "utf-8")) as Case;

// Те же ожидания, что в tests/test_regions.py (DEMO): сервер и интерфейс называют табличку одинаково.
const DEMO: Record<string, Record<string, string>> = {
  "lab-305": { pat_wall_impact: "wall", pat_floor_drips: "floor", mug: "surface", stand: "surface", box: "floor" },
  "stairs-02": { pat_step_wall: "wall", briefcase: "floor", glasses: "surface" },
};

for (const [id, want] of Object.entries(DEMO)) {
  test(`${id}: метки на полу и на мебели — домик, на стене — наклейка, как в отчёте`, () => {
    const c = load(id);
    const got = Object.fromEntries(evidenceMarkers(c).map((m) => [m.id, markerPlace(c, m.positionMm).support]));
    for (const [mid, s] of Object.entries(want)) assert.equal(got[mid], s, mid);
  });
}

test("наклейка на стене смотрит в комнату, домик на столе стоит на его верху", () => {
  const c = load("lab-305");
  const wall = markerPlace(c, [0, 1500, 1800]);
  assert.equal(markerShape(wall.support), "sticker");
  assert.deepEqual(wall.normal?.map((v) => Math.round(v)), [1, 0]); // западная стена x = 0 → нормаль +x
  const stand = evidenceMarkers(c).find((m) => m.id === "stand")!;
  const on = markerPlace(c, stand.positionMm);
  assert.equal(markerShape(on.support), "tent");
  assert.equal(on.baseMm, c.furniture.find((f) => f.id === on.furnitureId)!.maxMm[1]);
});
