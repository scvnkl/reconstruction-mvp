// Темп ленты ИИ: группы знаков, догоняние буфера, откат при переписанном ответе.
import assert from "node:assert/strict";
import { test } from "node:test";
import { flatten, keepShown, revealLines, stepSize, TICK_MS } from "./typewriter.ts";

test("спокойный темп: по 2 знака за шаг, около 60 знаков в секунду", () => {
  assert.equal(stepSize(1), 1);
  assert.equal(stepSize(5), 2);
  assert.equal(stepSize(20), 2);
  assert.ok((2 * 1000) / TICK_MS >= 50 && (2 * 1000) / TICK_MS <= 70);
  assert.equal(stepSize(0), 0);
});

test("большой буфер догоняется примерно за секунду, а не за минуту", () => {
  for (const backlog of [300, 900, 1200]) {
    let left = backlog;
    let steps = 0;
    while (left > 0) {
      left -= stepSize(left);
      steps++;
    }
    assert.ok(steps * TICK_MS <= 2000, `${backlog} знаков за ${steps * TICK_MS} мс`);
  }
  assert.equal(stepSize(10_000), 80, "группа не больше 80 знаков — это всё ещё печать, а не вспышка");
});

test("дописанный текст не откатывает показанное, переписанный — откатывает до общего начала", () => {
  assert.equal(keepShown("Версия H1", "Версия H1. Несчастный", 9), 9);
  assert.equal(keepShown("Версия H1. Нап", "Версия H1. Несч", 14), 12);
  // повтор после стража: ответ начат заново
  assert.equal(keepShown("H1. Несчастный случай", "", 21), 0);
});

test("видимые строки: последняя обрезана, перевод строки считается знаком", () => {
  const lines = [
    { tone: "head" as const, text: "H1. Падение" },
    { tone: "yes" as const, text: "капли у стола" },
  ];
  assert.equal(flatten(lines), "H1. Падение\nкапли у стола");
  assert.deepEqual(revealLines(lines, 4), [{ tone: "head", text: "H1. " }]);
  assert.deepEqual(revealLines(lines, 11), [lines[0]]);
  assert.deepEqual(revealLines(lines, 12), [lines[0]]);
  assert.deepEqual(revealLines(lines, 15), [lines[0], { tone: "yes", text: "кап" }]);
  assert.deepEqual(revealLines(lines, 999), lines);
  assert.deepEqual(revealLines(lines, 0), []);
});
