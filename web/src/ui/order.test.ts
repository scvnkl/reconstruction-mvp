import { test } from "node:test";
import assert from "node:assert/strict";
import { byVersionId, sortVersions } from "./order.ts";

test("версии идут по номеру, а не по счёту и не по порядку ответа ИИ", () => {
  assert.deepEqual(byVersionId(["H2", "H3", "H4", "H1"]), ["H1", "H2", "H3", "H4"]);
  assert.deepEqual(byVersionId(["H10", "H2", "H1"]), ["H1", "H2", "H10"]);
  assert.deepEqual(byVersionId(["H2b", "H2", "A1"]), ["A1", "H2", "H2b"]);
});

test("sortVersions не меняет исходный список", () => {
  const src = [{ id: "H3" }, { id: "H1" }];
  assert.deepEqual(sortVersions(src).map((h) => h.id), ["H1", "H3"]);
  assert.equal(src[0].id, "H3");
});
