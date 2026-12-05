import assert from "node:assert/strict";
import { test } from "node:test";
import { atClock, blankScenario, fromClock, nextId, stepReady, useSim } from "./sim.ts";

test("время шага: часы дела ↔ секунды от начала, через полночь", () => {
  assert.equal(atClock("20:00", 75), "20:01:15");
  assert.equal(atClock("23:59", 90), "00:00:30");
  assert.equal(fromClock("20:00", "20:01:15"), 75);
  assert.equal(fromClock("23:59", "00:00:30"), 90);
  assert.equal(fromClock("20:00", "20:05"), 300);
  assert.equal(fromClock("20:00", "8 вечера"), null);
  assert.equal(fromClock("20:00", "25:00"), null);
});

test("черновик: шаги получают свободные id, правка делает расчёт устаревшим", () => {
  const st = useSim.getState();
  st.reset("lab-305");
  const a = st.addStep("move", "chair", 0);
  const b = useSim.getState().addStep("throw", "mug", 5);
  assert.deepEqual([a, b], ["s1", "s2"]);
  assert.equal(useSim.getState().openStep, "s2");
  assert.equal(stepReady(useSim.getState().draft.steps[0]), false);
  useSim.getState().setResult({ scenarioId: "sc1", steps: [], endS: 0, verdict: "consistent", summary: "" });
  assert.equal(useSim.getState().stale, false);
  useSim.getState().patchStep("s1", { toMm: [1000, 1000] });
  assert.equal(useSim.getState().stale, true);
  assert.equal(stepReady(useSim.getState().draft.steps[0]), true);
  useSim.getState().removeStep("s1");
  assert.equal(nextId("s", useSim.getState().draft.steps.map((s) => s.id)), "s1");
  assert.equal(blankScenario(3).id, "sc3");
});
