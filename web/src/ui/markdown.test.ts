import { test } from "node:test";
import assert from "node:assert/strict";
import { inline, parseMarkdown } from "./markdown.ts";

test("строчная разметка: жирный, код, ссылка, экранированная черта", () => {
  assert.deepEqual(inline("**противоречит**: `src_a` [открыть](/api/x) a\\|b"), [
    { type: "b", text: "противоречит" },
    { type: "text", text: ": " },
    { type: "code", text: "src_a" },
    { type: "text", text: " " },
    { type: "a", text: "открыть", href: "/api/x" },
    { type: "text", text: " a|b" },
  ]);
});

test("блоки отчёта: заголовок, список, таблица с чертой в ячейке", () => {
  const md = "# Отчёт\n\nабзац\n\n- раз\n- два\n\n| A | B |\n|---|---|\n| 1 | x\\|y |\n| 2 | z |\n";
  const b = parseMarkdown(md);
  assert.deepEqual(b.map((x) => x.type), ["h", "p", "ul", "table"]);
  const t = b[3] as Extract<(typeof b)[number], { type: "table" }>;
  assert.equal(t.rows.length, 2);
  assert.deepEqual(t.rows[0][1], [{ type: "text", text: "x|y" }]);
});
