import { test } from "node:test";
import assert from "node:assert/strict";
import { parseSse, titlesSoFar } from "./sse.ts";

test("SSE: события целиком, хвост остаётся до следующего куска", () => {
  const a = parseSse('event: delta\ndata: {"type":"delta","text":"{\\"t"}\n\nevent: de');
  assert.deepEqual(a.events, [{ type: "delta", text: '{"t' }]);
  const b = parseSse(a.rest + 'lta\ndata: {"type":"delta","text":"x"}\n\n: ping\n\n');
  assert.deepEqual(b.events, [{ type: "delta", text: "x" }]);
  assert.equal(b.rest, "");
});

test("названия версий видны, пока модель ещё пишет ответ", () => {
  const partial = '{"hypotheses": [{"title": "Падение со \\"стремянки\\"", "category": "accident"}, {"title": "Нападе';
  assert.deepEqual(titlesSoFar(partial), ['Падение со "стремянки"']);
});
