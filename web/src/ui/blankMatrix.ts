// Пустая матрица версий — не заглушка, а бланк: по строкам то, чем дело проверит каждую версию,
// со счётом материалов из самого дела; по столбцам — три места, которые детектив обязан занять
// (одно из них — несчастный случай). Пока версий нет, в клетках «?»: проверять нечего.
import type { Case } from "../types/generated";

const plural = (n: number, one: string, few: string, many: string) => {
  const d = n % 10, h = n % 100;
  return d === 1 && h !== 11 ? one : d >= 2 && d <= 4 && (h < 10 || h >= 20) ? few : many;
};

export interface BlankRow { what: string; count: number; unit: string }

/** Чем дело проверит версии: только то, что в деле есть (строки с нулём — тоже, чтобы было видно, чего не хватает). */
export function blankRows(c: Case): BlankRow[] {
  return [
    { what: "Брызги", count: c.patterns.length, unit: plural(c.patterns.length, "узор", "узора", "узоров") },
    { what: "Химия", count: c.samples.length, unit: plural(c.samples.length, "проба", "пробы", "проб") },
    { what: "Время", count: c.observations.length, unit: plural(c.observations.length, "наблюдение", "наблюдения", "наблюдений") },
    { what: "Показания", count: c.statements.length, unit: plural(c.statements.length, "показание", "показания", "показаний") },
    { what: "Физика", count: 1, unit: "сцена" },
  ];
}

/** Бланк моноширинным текстом: ширина строк одинаковая, клетки — «?». */
export function blankMatrix(c: Case): string {
  const rows = blankRows(c).map((r) => `${r.what} · ${r.count} ${r.unit}`);
  const w = Math.max(24, ...rows.map((r) => r.length));
  const cols = ["H1", "H2", "H3"];
  const cell = 5;
  const row = (left: string, cells: string[]) => `${left.padEnd(w)} │ ${cells.map((x) => x.padEnd(cell)).join("")}`;
  const head = row("", cols);
  const rule = `${"─".repeat(w)}─┼─${"─".repeat(cols.length * cell)}`;
  const body = rows.map((r) => row(r, cols.map(() => " ?")));
  // третье место детектив обязан отдать несчастному случаю
  const foot = row("", ["", "", "└ НС"]);
  return [head, rule, ...body, rule, foot].join("\n");
}
