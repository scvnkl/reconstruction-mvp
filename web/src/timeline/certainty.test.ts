import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Case } from "../types/generated";
import { anchors, segments, shares, statusAt, stepAnchor, ANCHOR_S } from "./certainty.ts";

const c = JSON.parse(readFileSync(new URL("../../../cases/lab-305/case.json", import.meta.url), "utf8")) as Case;
const at = (clock: string) => {
  const [h, m] = clock.split(":").map(Number);
  return (h - 18) * 3600 + m * 60;
};

test("отрезки покрывают всё дело без пропусков и наложений", () => {
  const segs = segments(c);
  assert.equal(segs[0].from, 0);
  assert.equal(segs[segs.length - 1].to, c.durationS);
  for (let i = 1; i < segs.length; i++) assert.equal(segs[i].from, segs[i - 1].to);
  for (let i = 1; i < segs.length; i++) assert.ok(segs[i].status !== segs[i - 1].status || segs[i].why !== segs[i - 1].why);
});

test("lab-305: до 19:40 ничего не известно, наблюдения установлены, между ними неопределённо", () => {
  const segs = segments(c);
  assert.equal(statusAt(segs, at("18:30")).status, "unknown");
  assert.equal(statusAt(segs, at("20:05")).status, "known");
  assert.match(statusAt(segs, at("20:05")).why, /Белов/);
  assert.equal(statusAt(segs, at("20:12")).status, "known");
  // Белов вышел в 20:31, Лебедева нашли в 21:20: между ними известны только концы
  assert.equal(statusAt(segs, at("20:50")).status, "partial");
  assert.equal(statusAt(segs, at("22:30")).status, "unknown");
  const s = shares(segs);
  assert.ok(Math.abs(s.known + s.partial + s.unknown - 1) < 1e-9);
  assert.ok(s.known < 0.1, "восстановлено точно — малая часть вечера");
});

test("ненадёжный материал не делает момент установленным", () => {
  const weak: Case = {
    ...c,
    sources: c.sources.map((x) => (x.id === "src_cam_corr_2007" ? { ...x, reliabilityWeight: 0.3 } : x)),
  };
  const t = at("20:07") + ANCHOR_S - 1; // после 20:05 + 90 с, внутри окна кадра 20:07
  assert.equal(statusAt(segments(weak), t).status, "partial");
  assert.equal(statusAt(segments(c), t).status, "known");
});

test("переход к соседнему наблюдению", () => {
  const list = anchors(c);
  assert.equal(stepAnchor(list, 0, 1)?.id, "obs_belov_out_1940");
  assert.equal(stepAnchor(list, at("20:05"), 1)?.id, "obs_unknown_2007");
  assert.equal(stepAnchor(list, at("20:05"), -1)?.id, "obs_belov_out_1940");
  assert.equal(stepAnchor(list, c.durationS, 1), null);
});
