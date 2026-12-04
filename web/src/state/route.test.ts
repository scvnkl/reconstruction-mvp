import { test } from "node:test";
import assert from "node:assert/strict";
import { EMPTY_ROUTE, isReturnPoint, nextRoute, panelOnReturn, parseRoute, routeSearch, sceneRoute, splitCell } from "./route.ts";

test("адрес проверки в матрице переживает запись и чтение", () => {
  const r = { ...EMPTY_ROUTE, caseId: "lab-305", section: "versions" as const, view: "matrix", cell: "H2:p_drops" };
  assert.deepEqual(parseRoute(routeSearch(r)), r);
});

test("адрес сцены: объект, версия и момент", () => {
  const r = { ...EMPTY_ROUTE, caseId: "lab-305", section: "place" as const, view: "3d", sel: "mug", h: "H2", t: 7920 };
  assert.equal(routeSearch(r), "?case=lab-305&v=3d&sel=mug&h=H2&t=7920");
  assert.deepEqual(parseRoute(routeSearch(r)), r);
});

test("раздел по умолчанию — место происшествия; чужие значения не принимаются", () => {
  const r = parseRoute("?case=lab-305&s=hack&v=matrix&t=-5&cell=bad");
  assert.equal(r.section, "place");
  assert.equal(r.view, "plan", "вид чужого раздела — вид по умолчанию");
  assert.equal(r.t, null, "отрицательное время");
  assert.equal(r.cell, null, "ячейка без версии");
});

test("старый адрес ?case= открывает дело как раньше", () => {
  assert.deepEqual(parseRoute("?case=stairs-02"), { ...EMPTY_ROUTE, caseId: "stairs-02" });
  assert.equal(routeSearch({ ...EMPTY_ROUTE }), "");
});

test("вид по умолчанию в адрес не пишется, но читается: «Назад» возвращает и вид", () => {
  assert.equal(routeSearch({ ...EMPTY_ROUTE, caseId: "lab-305", view: "plan" }), "?case=lab-305");
  assert.equal(parseRoute("?case=lab-305").view, "plan");
  assert.equal(parseRoute("?case=lab-305&s=materials").view, "list");
  assert.equal(parseRoute("?case=lab-305&s=report").view, null, "у отчёта видов нет");
});

test("ячейка делится на версию и строку", () => {
  assert.deepEqual(splitCell("H2:physics"), { h: "H2", line: "physics" });
  assert.deepEqual(splitCell("H10:p:x"), { h: "H10", line: "p:x" });
});

// Маршрут Б: оценка H2 в матрице → основание → «Открыть в сцене» → «Вернуться к проверке H2».
const check = { ...EMPTY_ROUTE, caseId: "lab-305", section: "versions" as const, view: "matrix", h: "H2", cell: "H2:H2p2" };

test("ячейка матрицы живёт только в разделе «Версии»", () => {
  assert.equal(nextRoute(check, { section: "materials", view: "list" }).cell, null);
  assert.equal(nextRoute(check, { view: "next" }).cell, "H2:H2p2", "другой вид того же раздела ячейку не теряет");
  assert.equal(nextRoute(check, { sel: "mug" }).sel, "mug");
});

test("«Открыть в сцене» несёт объект, версию и момент и не пишет ячейку в адрес сцены", () => {
  const r = sceneRoute(check, { sel: "pat_floor_drips", t: 7200 });
  assert.equal(r.caseId, "lab-305");
  assert.equal(r.section, "place");
  assert.equal(r.view, "3d");
  assert.equal(r.sel, "pat_floor_drips");
  assert.equal(r.h, "H2", "версия не задана — остаётся та, что проверяли");
  assert.equal(r.t, 7200);
  assert.equal(r.cell, null);
  assert.equal(routeSearch(r), "?case=lab-305&v=3d&sel=pat_floor_drips&h=H2&t=7200");
  assert.equal(sceneRoute(check, { h: null }).h, null, "явный null снимает версию");
});

test("«Назад» браузера из сцены узнаёт точку проверки; сама сцена и другое дело — нет", () => {
  const back = parseRoute(routeSearch(check));
  assert.ok(isReturnPoint(check, back));
  assert.ok(!isReturnPoint(check, parseRoute(routeSearch(sceneRoute(check, { sel: "mug" })))));
  assert.ok(!isReturnPoint(check, { ...back, cell: "H2:H2p1" }), "другая ячейка — не та проверка");
  assert.ok(!isReturnPoint(check, { ...back, caseId: "stairs-02" }), "другое дело — не та проверка");
});

test("после возврата панель снова показывает то, что было открыто, кроме промежуточного фрагмента плана", () => {
  const basis = { kind: "basis", cell: "H2:H2p2" };
  const plan = { kind: "plan", ids: ["pat_floor_drips"] };
  const source = { kind: "source", id: "src_photo_drops" };
  assert.equal(panelOnReturn(basis, check), basis);
  assert.equal(panelOnReturn(source, check), source);
  assert.equal(panelOnReturn(plan, check), null, "у ячейки панель покажет её основание");
  assert.equal(panelOnReturn(plan, { ...check, section: "materials", cell: null }), plan);
  assert.equal(panelOnReturn(null, check), null);
});
