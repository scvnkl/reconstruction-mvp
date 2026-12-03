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

test("утверждения по-русски: зоны в кавычках, время из секунд дела", async () => {
  const { readFileSync } = await import("node:fs");
  const { describeClaim } = await import("./labels.ts");
  const c = JSON.parse(readFileSync(new URL("../../../cases/lab-305/case.json", import.meta.url), "utf8"));
  assert.equal(describeClaim(c, { kind: "at", objectId: "belov", placeId: "outside", t: 6000 }), "Белов А. Д.: вне здания в 19:40");
  assert.match(
    describeClaim(c, { kind: "drip_direction", patternId: "pat_floor_drips", fromPlaceId: "lab_desk", toPlaceId: "lab_ladder" }),
    /след ведёт из зоны «у рабочего стола» в зону «у стеллажа и стремянки»/,
  );
  assert.match(describeClaim(c, { kind: "blood_origin", patternId: "pat_wall_impact", placeId: "lab_desk", heightMm: [900, 1400] }), /источник в зоне «у рабочего стола» на высоте 900–1\s400 мм/);
});
