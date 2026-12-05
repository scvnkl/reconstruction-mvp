import assert from "node:assert/strict";
import { test } from "node:test";
import { formatLength, scaleStepMm } from "./regions.ts";

test("длины: метры с запятой, в США — футы и дюймы, как в backend/regions.py", () => {
  assert.equal(formatLength(1250, "ru"), "1,25 м");
  assert.equal(formatLength(1250, "us"), "4′ 1″");
  assert.equal(formatLength(304.8, "us"), "1′ 0″");
  assert.equal(formatLength(6000, "eu", 1), "6,0 м");
  assert.equal(scaleStepMm("us"), 914.4);
  assert.equal(scaleStepMm("cn"), 1000);
});
