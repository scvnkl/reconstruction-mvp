import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Case, Hypothesis } from "../types/generated";
import { tracks } from "./tracks.ts";

const c = JSON.parse(readFileSync(new URL("../../../cases/lab-305/case.json", import.meta.url), "utf8")) as Case;
const fx = JSON.parse(readFileSync(new URL("../../../cases/lab-305/fixtures/hypotheses.json", import.meta.url), "utf8"));
const H = (id: string) => fx.hypotheses.find((h: Hypothesis) => h.id === id) as Hypothesis;

test("треки: все люди, точки по времени, пропуски покрывают всё остальное", () => {
  const list = tracks(c, null);
  assert.deepEqual(list.filter((t) => t.kind === "person").map((t) => t.objectId), ["lebedev", "belov", "osipov", "somova", "unknown1"]);
  const belov = list.find((t) => t.objectId === "belov")!;
  assert.deepEqual(belov.points.map((p) => p.t), [6000, 7500, 9060]);
  assert.deepEqual(belov.gaps, [
    { from: 0, to: 6000 },
    { from: 6000, to: 7500 },
    { from: 7500, to: 9060 },
    { from: 9060, to: 18000 },
  ]);
  assert.equal(belov.points[0].sourceType, "log");
  // о ком наблюдений нет — один сплошной пропуск, а не выдуманная точка
  const osipov = list.find((t) => t.objectId === "osipov")!;
  assert.deepEqual(osipov.points, []);
  assert.deepEqual(osipov.gaps, [{ from: 0, to: 18000 }]);
  assert.ok(list.every((t) => t.version.length === 0), "без выбранной версии полосы версии нет");
});

test("полоса версии — только то, что версия утверждает о человеке со временем", () => {
  const h2 = tracks(c, H("H2"));
  const belov = h2.find((t) => t.objectId === "belov")!;
  assert.deepEqual(belov.version, [{ from: 7200, to: 9000, predictionId: "H2p4", placeId: "building", how: "sometime" }]);
  assert.ok(tracks(c, H("H1")).every((t) => t.version.length === 0));
});
