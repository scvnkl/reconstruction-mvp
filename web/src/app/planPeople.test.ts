// Подписи людей на плане: текст и место (не на номерах улик, не за краем чертежа).
import assert from "node:assert/strict";
import { test } from "node:test";
import { labelSpot, planCaption } from "./planPeople.ts";

const bounds = { x0: -500, y0: -500, x1: 6500, y1: 4500 };
const size = { w: 900, lineH: 180, lines: 2 };

test("подпись: действие и вид знания", () => {
  assert.equal(planCaption({ kind: "version", doing: "толкает" }, "H2"), "толкает · версия H2");
  assert.equal(planCaption({ kind: "version" }, null), "версия");
  assert.equal(planCaption({ kind: "observed", doing: "лежит" }), "лежит");
  // о наблюдении без позы сказать нечего: вид знания и так виден по контуру
  assert.equal(planCaption({ kind: "observed" }), "");
  assert.equal(planCaption({ kind: "assumed", doing: "переход" }), "переход · предположение");
  assert.equal(planCaption({ kind: "stated", doing: "со слов: Ким" }), "со слов: Ким");
  assert.equal(planCaption({ kind: "stated" }), "со слов");
});

test("подпись над человеком, если там свободно", () => {
  const s = labelSpot(3000, 2000, 150, size, [], bounds);
  assert.equal(s.anchor, "middle");
  assert.ok(s.box.y1 <= 2000 - 150, "над меткой человека");
});

test("номер улики над человеком — подпись уходит в другую сторону и не закрывает его", () => {
  const tag = { x0: 2850, y0: 1400, x1: 3150, y1: 1800 };
  const s = labelSpot(3000, 2000, 150, size, [tag], bounds);
  const hit = Math.max(0, Math.min(s.box.x1, tag.x1) - Math.max(s.box.x0, tag.x0)) * Math.max(0, Math.min(s.box.y1, tag.y1) - Math.max(s.box.y0, tag.y0));
  assert.equal(hit, 0);
});

test("у верхнего края плана подпись не уходит за край", () => {
  const s = labelSpot(3000, -300, 150, size, [], bounds);
  assert.ok(s.box.y0 >= bounds.y0, `верх подписи ${s.box.y0} в пределах плана`);
});

test("у правого края — подпись слева или по центру, но в пределах плана", () => {
  const blockers = [
    { x0: 5600, y0: 1000, x1: 6600, y1: 1850 },
    { x0: 5600, y0: 2150, x1: 6600, y1: 3000 },
  ];
  const s = labelSpot(6300, 2000, 150, size, blockers, bounds);
  assert.equal(s.anchor, "end");
  assert.ok(s.box.x0 >= bounds.x0 && s.box.x1 <= bounds.x1);
});
