import { test } from "node:test";
import assert from "node:assert/strict";
import { detectiveAnswer, detectiveText, expertAnswer, expertText, reviewText, scanJson } from "./readable.ts";

const answer = JSON.stringify({
  hypotheses: [
    { id: "H1", title: "Оступился на ступенях", category: "accident", predictions: [
      { claim: { kind: "presumptive_test", sampleId: "s1" }, expect: true, rationale: "кровь на перилах \"внизу\"", citations: ["s1"] },
      { claim: { kind: "sometime" }, expect: false, rationale: "никто не подходил", citations: [] },
    ] },
    { id: "H2", title: "Толкнули на пролёте", category: "crime", predictions: [] },
  ],
  checks: [{ label: "Осмотреть перила", options: ["шатаются", "крепкие"], outcomes: [{ hypothesisId: "H1", optionIndex: 0 }] }],
});

test("разбор JSON: пути и значения, экранирование", () => {
  const p = scanJson(answer);
  assert.deepEqual(p.find((x) => x.value === "Оступился на ступенях")?.path, ["hypotheses", 0, "title"]);
  assert.ok(p.some((x) => x.value === 'кровь на перилах "внизу"'));
  assert.deepEqual(p.find((x) => x.value === false)?.path, ["hypotheses", 0, "predictions", 1, "expect"]);
});

test("лента детектива — текст без JSON: версии, обоснования, что проверить", () => {
  const lines = detectiveText(answer);
  assert.deepEqual(lines.map((l) => l.tone), ["head", "yes", "no", "head", "ask"]);
  assert.equal(lines[0].text, "H1. Оступился на ступенях — несчастный случай");
  assert.equal(lines[4].text, "Проверить: Осмотреть перила (шатаются / крепкие)");
  for (const l of lines) assert.doesNotMatch(l.text, /[{}[\]]|"\w+":/);
});

test("недописанный ответ: каждая длина префикса разбирается без исключений, недописанная строка видна", () => {
  for (let n = 0; n <= answer.length; n++) detectiveText(answer.slice(0, n));
  const cut = answer.indexOf("никто") + 3;
  const lines = detectiveText(answer.slice(0, cut));
  assert.equal(lines.at(-1)?.text, "ник");
});

test("модель начала с прозы и ```json — показывается проза, кода нет", () => {
  const lines = detectiveText("Сначала разберу улики.\n```json\n{\"hypo");
  assert.deepEqual(lines, [{ tone: "text", text: "Сначала разберу улики." }]);
});

test("лента сверки: вердикт, вывод, ошибки версии, подтверждённое, недостающее", () => {
  const r = JSON.stringify({ verdict: "inconsistent", summary: "Голова была ниже.", wrong: [{ text: "высота удара", citations: [] }], supported: [{ text: "время", citations: [] }], missing: ["проба с перил"] });
  const lines = reviewText(r);
  assert.deepEqual(lines.map((l) => [l.tone, l.text]), [
    ["head", "Вердикт: не согласуется с уликами"],
    ["text", "Голова была ниже."],
    ["no", "высота удара"],
    ["yes", "время"],
    ["ask", "Не хватает: проба с перил"],
  ]);
});

test("лента эксперта: выводы со статусом, ограничения, нити — без JSON и служебных полей", () => {
  const answer = JSON.stringify({
    findings: [
      { text: "Источник брызг на высоте 1,13–1,17 м", status: "computed", citations: ["pat_wall_impact"] },
      { text: "Удар нанесён сидящему", status: "hypothesis", citations: [] },
    ],
    limitations: ["Прямые траектории без гравитации."],
    proposedThreads: [{ from: "pat_wall_impact", to: "lab_desk", kind: "relates", note: "брызги у стола" }],
  });
  assert.deepEqual(expertText(answer), [
    { tone: "text", text: "Источник брызг на высоте 1,13–1,17 м", tag: "вычислено" },
    { tone: "text", text: "Удар нанесён сидящему", tag: "гипотеза" },
    { tone: "head", text: "Чего это не доказывает" },
    { tone: "no", text: "Прямые траектории без гравитации." },
    { tone: "ask", text: "Нить на проверку: брызги у стола" },
  ]);
  // оборвано посреди строки: недописанный вывод виден, citations и pat_* — нет
  const cut = expertText(answer.slice(0, answer.indexOf("1,17") + 2));
  assert.deepEqual(cut, [{ tone: "text", text: "Источник брызг на высоте 1,13–1," }]);
  for (const l of expertText(answer)) assert.ok(!/[{}"]|pat_|citations/.test(l.text), l.text);
});

test("итог без потока печатается теми же строками, что поток", () => {
  const h = { id: "H1", title: "Падение", category: "accident", predictions: [{ id: "p1", claim: {}, expect: false, rationale: "капли у стола", citations: [] }] };
  const lines = detectiveText(detectiveAnswer([h as never], [{ id: "c1", label: "Отпечатки на кружке", options: ["есть", "нет"], expected: {} } as never]));
  assert.deepEqual(lines, [
    { tone: "head", text: "H1. Падение — несчастный случай" },
    { tone: "no", text: "капли у стола" },
    { tone: "ask", text: "Проверить: Отпечатки на кружке (есть / нет)" },
  ]);
  const ex = expertText(expertAnswer({ findings: [{ text: "Высота 1,1 м", status: "computed", citations: ["x"] }], limitations: [] }));
  assert.deepEqual(ex, [{ tone: "text", text: "Высота 1,1 м", tag: "вычислено" }]);
});
