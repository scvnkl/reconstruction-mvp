// Адрес рабочего места: дело, раздел, вид раздела, выбранный объект, версия, момент и ячейка матрицы.
// Кнопка «Назад» браузера и «Вернуться к проверке» восстанавливают по нему то место, где человек был.
// Модуль без React: его проверяют node --test.

export type Section = "place" | "materials" | "versions" | "report";
export type PlaceView = "plan" | "3d";
export type MaterialsView = "list" | "board" | "statements" | "expert";
export type VersionsView = "matrix" | "next";

export const SECTIONS: Section[] = ["place", "materials", "versions", "report"];
const VIEWS: Record<Section, string[]> = {
  place: ["plan", "3d"],
  materials: ["list", "board", "statements", "expert"],
  versions: ["matrix", "next"],
  report: [],
};

export interface Route {
  caseId: string | null;
  section: Section;
  /** Вид внутри раздела (План / 3D, Список / Схема связей, …); null — вид по умолчанию. */
  view: string | null;
  /** Выбранный объект дела (метка, карточка). */
  sel: string | null;
  /** Версия, призрак и событие которой показывает сцена. */
  h: string | null;
  /** Момент, секунды от начала дела. */
  t: number | null;
  /** Ячейка матрицы: «H2:ид_предсказания», «H2:physics» или «H2:review». */
  cell: string | null;
}

export const EMPTY_ROUTE: Route = { caseId: null, section: "place", view: "plan", sel: null, h: null, t: null, cell: null };

export function parseRoute(search: string): Route {
  const q = new URLSearchParams(search);
  const s = q.get("s");
  const section: Section = SECTIONS.includes(s as Section) ? (s as Section) : "place";
  const v = q.get("v");
  const t = q.get("t");
  const tNum = t === null || t.trim() === "" ? NaN : Number(t);
  const cell = q.get("cell");
  return {
    caseId: q.get("case") || null,
    section,
    // нет вида или чужой — вид раздела по умолчанию: «Назад» к адресу без v возвращает и вид
    view: v && VIEWS[section].includes(v) ? v : (VIEWS[section][0] ?? null),
    sel: q.get("sel") || null,
    h: q.get("h") || null,
    t: Number.isFinite(tNum) && tNum >= 0 ? tNum : null,
    cell: cell && /^[^:]+:.+$/.test(cell) ? cell : null,
  };
}

/** Строка адреса: пустые поля и значения по умолчанию не пишутся. Без дела — пустая строка (реестр). */
export function routeSearch(r: Route): string {
  if (!r.caseId) return "";
  const q = new URLSearchParams();
  q.set("case", r.caseId);
  if (r.section !== "place") q.set("s", r.section);
  // вид по умолчанию (первый в разделе) в адрес не пишем
  if (r.view && VIEWS[r.section].includes(r.view) && r.view !== VIEWS[r.section][0]) q.set("v", r.view);
  if (r.sel) q.set("sel", r.sel);
  if (r.h) q.set("h", r.h);
  if (r.t !== null) q.set("t", String(Math.round(r.t)));
  if (r.cell) q.set("cell", r.cell);
  return `?${q.toString()}`;
}

/** Следующее место работы внутри дела: к текущему добавить изменения. Ячейка матрицы — адрес только «Версий». */
export function nextRoute(current: Route, patch: Partial<Route>): Route {
  const r = { ...current, ...patch };
  if (r.section !== "versions") r.cell = null;
  return r;
}

/** «Открыть в сцене»: место происшествия в 3D; объект, версия и момент меняются, только если заданы. */
export function sceneRoute(current: Route, target: { sel?: string | null; h?: string | null; t?: number | null }): Route {
  const patch: Partial<Route> = { section: "place", view: "3d" };
  if (target.sel !== undefined) patch.sel = target.sel;
  if (target.h !== undefined) patch.h = target.h;
  if (target.t !== undefined) patch.t = target.t;
  return nextRoute(current, patch);
}

/** «Назад» браузера привёл туда, откуда уходили в сцену: то же дело, тот же раздел, та же ячейка. */
export function isReturnPoint(from: Route, r: Route): boolean {
  return r.caseId === from.caseId && r.section === from.section && r.cell === from.cell;
}

/**
 * Что снова открыть в панели после возврата. Фрагмент плана — промежуточный шаг: при возврате к ячейке
 * матрицы панель показывает основание ячейки (его ставит сам адрес), а не фрагмент.
 */
export function panelOnReturn<T extends { kind: string }>(item: T | null, back: Route): T | null {
  return !item || (item.kind === "plan" && back.cell) ? null : item;
}

/** Ячейка матрицы: «H2:pred_3» → версия и строка. */
export function splitCell(cell: string): { h: string; line: string } {
  const i = cell.indexOf(":");
  return { h: cell.slice(0, i), line: cell.slice(i + 1) };
}
