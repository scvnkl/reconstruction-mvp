// Лента агента как данные: запуски не смешиваются, повтор после стража — с чистого листа,
// рассуждение модели не хранится, черновик подписан до решения стража.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { AgentEvent } from "../types/generated";
import { type Control, draftOf, idle, type Tape, tapeReduce, tapeStatus } from "./tape.ts";

const ev = (e: Partial<AgentEvent> & { type: AgentEvent["type"] }) => e as AgentEvent;
const play = (...actions: (AgentEvent | Control)[]) => actions.reduce<Tape>(tapeReduce, idle());

test("поток: этап, текст, страж, итог", () => {
  let t = play({ type: "start" }, ev({ type: "stage", attempt: 1, model: "qwen-3-6-plus", text: "Модель пишет ответ" }));
  assert.equal(tapeStatus(t), "ждёт первые слова модели");
  t = tapeReduce(t, ev({ type: "delta", kind: "think", text: "секретное рассуждение" }));
  assert.equal(tapeStatus(t), "обдумывает ответ");
  assert.ok(!JSON.stringify(t).includes("секретное"), "рассуждение модели не хранится");
  t = tapeReduce(t, ev({ type: "delta", kind: "answer", text: '{"hypotheses":[{"title":"Пад' }));
  assert.equal(tapeStatus(t), "пишет ответ");
  assert.equal(draftOf(t)?.kind, "draft");
  t = tapeReduce(t, ev({ type: "guard", attempt: 1, passed: true, errors: [] }));
  assert.equal(draftOf(t)?.kind, "ok");
  t = tapeReduce(t, { type: "finish", outcome: { tone: "ok", text: "страж принял ответ" } });
  assert.equal(t.status, "done");
  assert.equal(t.model, "qwen-3-6-plus");
});

test("страж вернул ответ: вторая попытка пишется с чистого листа", () => {
  const t = play(
    { type: "start" },
    ev({ type: "stage", attempt: 1 }),
    ev({ type: "delta", kind: "answer", text: "первый ответ" }),
    ev({ type: "guard", attempt: 1, passed: false, errors: ["число не из расчёта", "нет ссылки"] }),
  );
  assert.match(tapeStatus(t), /нарушения \(2\)/);
  const again = tapeReduce(t, ev({ type: "stage", attempt: 2 }));
  assert.equal(again.answer, "");
  assert.equal(again.guard, null);
  assert.equal(tapeStatus(again), "страж вернул ответ — модель пишет заново");
});

test("кэш и учебный пример подписаны", () => {
  const cached = play({ type: "start" }, ev({ type: "delta", kind: "answer", text: "{", cached: true }));
  assert.equal(cached.cached, true);
  assert.equal(tapeStatus(cached), "повторяет ответ из кэша");
  const ex = play({ type: "example", answer: '{"hypotheses":[]}', text: "учебный пример внесён в матрицу" });
  assert.equal(ex.source, "example");
  assert.equal(ex.status, "done");
  assert.equal(draftOf(ex)?.kind, "example");
});

test("новый запуск — новая лента; события после итога ленту не меняют", () => {
  const first = play({ type: "start" }, ev({ type: "delta", kind: "answer", text: "старый" }), { type: "fail", message: "сеть" });
  assert.equal(first.status, "error");
  assert.equal(tapeStatus(first), "не ответил");
  // поздний кусочек старого ответа после ошибки
  assert.equal(tapeReduce(first, ev({ type: "delta", kind: "answer", text: " хвост" })).answer, "старый");
  const second = tapeReduce(first, { type: "start" });
  assert.equal(second.run, first.run + 1);
  assert.equal(second.answer, "");
  assert.equal(second.error, null);
  // итог без потока: текст берётся из итога
  const whole = tapeReduce(second, { type: "finish", outcome: { tone: "ok", text: "готово" }, answer: '{"findings":[]}' });
  assert.equal(whole.answer, '{"findings":[]}');
  // ручной режим: текста нет — пометки «черновик» нет
  const manual = play({ type: "start" }, { type: "finish", outcome: { tone: "manual", text: "ИИ выключен" } });
  assert.equal(draftOf(manual), null);
});
