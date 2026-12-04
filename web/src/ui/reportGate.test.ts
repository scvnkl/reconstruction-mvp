import { test } from "node:test";
import assert from "node:assert/strict";
import { createGate, isNoise } from "./reportGate.ts";

test("повтор той же ошибки получает код первого отчёта и не шлётся снова", async () => {
  const g = createGate();
  let calls = 0;
  const send = async () => (++calls, "abc123");
  assert.equal(await g.report("Maximum update depth exceeded", send), "abc123");
  assert.equal(await g.report("Maximum update depth exceeded", send), "abc123");
  assert.equal(calls, 1);
});

test("шум браузера не отправляется", async () => {
  assert.ok(isNoise("ResizeObserver loop completed with undelivered notifications."));
  const g = createGate();
  assert.equal(await g.report("ResizeObserver loop limit exceeded", async () => "x"), null);
  assert.equal(g.sent, 0);
});

test("предел отчётов и отказ сервера дают null без исключения", async () => {
  const g = createGate(1);
  assert.equal(await g.report("a", async () => { throw new Error("сеть"); }), null);
  assert.equal(await g.report("b", async () => "y"), null);
  assert.equal(g.sent, 1);
});
