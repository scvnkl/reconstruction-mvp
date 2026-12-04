// «Атлас улик» по делу (задание 16): этюды собраны из дела и ведут в нужное место. node --test src/ui/atlas.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { etudesFor } from "../app/atlas.ts";

const view = (id: string) => ({
  case: JSON.parse(readFileSync(new URL(`../../../cases/${id}/case.json`, import.meta.url), "utf-8")),
  state: { threads: [], hypotheses: [], checks: [], cardPositions: {}, clarifications: [] },
});

for (const id of ["lab-305", "stairs-02"]) {
  test(`${id}: три этюда с числом вариантов под рисунки (3, 4, 3), каждый ведёт в дело`, () => {
    const [board, film, scope] = etudesFor(view(id) as never);
    assert.deepEqual([board.options.length, film.options.length, scope.options.length], [3, 4, 3]);
    for (const e of [board, film, scope]) assert.ok(e.options.every((o) => o.go), e.scene);
    assert.equal(board.legends?.length, 3);
  });
}

test("перемотка: третий кадр — самый длинный пропуск, плеер встаёт в его середину, кадры по краям", () => {
  const [, film] = etudesFor(view("lab-305") as never);
  const [a, b, gap, c] = film.options;
  assert.equal(gap.code, "––");
  assert.ok(gap.go?.kind === "time" && a.go?.kind === "time" && b.go?.kind === "time" && c.go?.kind === "time");
  const t = (o: typeof a) => (o.go as { t: number }).t;
  assert.ok(t(a) <= t(b) && t(b) < t(gap) && t(gap) < t(c), [t(a), t(b), t(gap), t(c)].join(" "));
});

test("спектр: пробы дела открывают химика, недостающие — «что проверить дальше»", () => {
  const [, , scope] = etudesFor(view("lab-305") as never);
  assert.deepEqual(scope.options.map((o) => o.go), [
    { kind: "select", id: "smp_mug", tab: "expert" },
    { kind: "select", id: "smp_stand", tab: "expert" },
    { kind: "tab", tab: "next" },
  ]);
});

test("доска: материал с нитями — первым", () => {
  const [board] = etudesFor(view("lab-305") as never);
  assert.ok(board.options[0].noteLabel.startsWith("Нитей: "), board.options[0].noteLabel);
});
