import assert from "node:assert/strict";
import { test } from "node:test";
import type { SimPose, SimStep } from "../types/generated";
import { movedIds, planPath, poseAt, simSpans, simWindow, startPose } from "./simPose.ts";

const pose = (t: number, x: number, z: number, extra: Partial<SimPose> = {}): SimPose => ({ t, centerMm: [x, 450, z], yawDeg: 0, pitchDeg: 0, rollDeg: 0, ...extra });

function step(id: string, objectId: string, track: SimPose[]): SimStep {
  return {
    stepId: id, kind: "move", objectId, objectLabel: objectId, objectKind: "furniture", sizeMm: [450, 900, 450],
    startS: track[0].t, durationS: track[track.length - 1].t - track[0].t, massKg: 6, track, restsOn: "floor",
    endMm: track[track.length - 1].centerMm, checks: [], numbers: {}, notes: [], verdict: "consistent", summary: "",
  };
}

// стул отодвинули в 10 с, потом в 20 с опрокинули
const steps = [
  step("b", "chair", [pose(20, 1000, 2000), pose(21, 1000, 2200, { pitchDeg: 90 })]),
  step("a", "chair", [pose(10, 1000, 1000), pose(12, 1000, 2000)]),
  step("c", "mug", [pose(15, 300, 300)]),
];

test("до первого шага предмет на своём месте, между точками — по прямой, после — где оставили", () => {
  assert.deepEqual(poseAt(steps, "chair", 0)?.centerMm, [1000, 450, 1000]);
  assert.deepEqual(poseAt(steps, "chair", 11)?.centerMm, [1000, 450, 1500]);
  assert.deepEqual(poseAt(steps, "chair", 15)?.centerMm, [1000, 450, 2000]);
  const fall = poseAt(steps, "chair", 20.5)!;
  assert.equal(fall.pitchDeg, 45);
  assert.deepEqual(fall.centerMm, [1000, 450, 2100]);
  assert.equal(poseAt(steps, "chair", 99)?.pitchDeg, 90);
  assert.equal(poseAt(steps, "sofa", 11), null);
  assert.deepEqual(startPose(steps, "chair")?.centerMm, [1000, 450, 1000]);
});

test("предметы, отрезки реального времени и окно сценария", () => {
  assert.deepEqual(movedIds({ scenarioId: "s", steps, endS: 21, verdict: "consistent", summary: "" }), ["chair", "mug"]);
  const res = { scenarioId: "s", steps, endS: 21, verdict: "consistent" as const, summary: "" };
  assert.deepEqual(simSpans(res), [[10, 12.5], [15, 15.5], [20, 21.5]]);
  assert.deepEqual(simWindow(res), [10, 21.5]);
  assert.deepEqual(simWindow(null), null);
  assert.deepEqual(planPath(steps, "chair"), [[1000, 1000], [1000, 2000], [1000, 2000], [1000, 2200]]);
});
