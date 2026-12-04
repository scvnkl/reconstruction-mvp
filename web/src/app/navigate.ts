// Переходы внутри дела: разделы, виды, «Открыть в сцене» и «Вернуться к проверке». Всё, что меняет место
// работы, пишется в адрес: кнопка «Назад» браузера ведёт туда же, куда кнопка возврата.
import { useAnalysis } from "../state/analysis";
import { useBoard } from "../state/board";
import { useInspector, type InspectorItem } from "../state/inspector";
import { nextRoute, panelOnReturn, parseRoute, routeSearch, sceneRoute, type Route, type Section } from "../state/route.ts";
import { useScene } from "../state/scene";
import { useWorkspace, viewOf, type ReturnPoint } from "../state/workspace";

/** Прокручиваемая область раздела (data-section-scroll на её корне). */
const scroller = (s: Section) => document.querySelector<HTMLElement>(`[data-section-scroll="${s}"]`);

/** Где человек сейчас: из хранилищ, дело — из адреса. */
export function readRoute(): Route {
  const w = useWorkspace.getState();
  const s = useScene.getState();
  return {
    caseId: parseRoute(location.search).caseId,
    section: w.section,
    view: viewOf(w, w.section),
    sel: s.selectedId,
    h: s.selectedHypothesisId,
    t: s.t === null ? null : Math.round(s.t),
    cell: w.section === "versions" ? w.cell : null,
  };
}

/** Идёт applyRoute: выбор меняется по адресу, и адрес догонять не нужно (иначе затрётся прошлая запись истории). */
let applying = false;

/** Поставить хранилища по адресу (переход, «Назад» браузера, возврат к проверке). Дело меняет App. */
export function applyRoute(r: Route): void {
  applying = true;
  try {
    applyStores(r);
  } finally {
    applying = false;
  }
}

function applyStores(r: Route): void {
  const w = useWorkspace.getState();
  if (r.section !== w.section) {
    const el = scroller(w.section);
    if (el) w.saveScroll(w.section, el.scrollTop);
    w.setSection(r.section);
  }
  if (r.view) {
    if (r.section === "place") w.setPlaceView(r.view as never);
    if (r.section === "materials") w.setMaterialsView(r.view as never);
    if (r.section === "versions") w.setVersionsView(r.view as never);
  }
  const s = useScene.getState();
  if (s.selectedId !== r.sel) s.select(r.sel);
  if (s.selectedHypothesisId !== r.h) {
    s.selectHypothesis(r.h);
    // версия и момент пришли вместе: событие версии не переставит плеер на своё начало
    if (r.h && r.t !== null) s.setHoldT(true);
  }
  // в адресе момент округлён до секунды: та же секунда — не повод останавливать воспроизведение
  if (r.t !== null && (s.t === null || Math.round(s.t) !== r.t)) {
    s.setPlaying(false);
    s.setT(r.t);
  }
  if (r.section === "versions") {
    w.setCell(r.cell);
    const ins = useInspector.getState();
    if (r.cell && !(ins.item?.kind === "basis" && ins.item.cell === r.cell)) ins.open({ kind: "basis", cell: r.cell });
  }
}

function write(r: Route, how: "push" | "replace") {
  const url = routeSearch(r) || location.pathname;
  if (url === location.search) return;
  if (how === "push") history.pushState(null, "", url);
  else history.replaceState(null, "", url);
}

export function navigate(patch: Partial<Route>, how: "push" | "replace" = "push"): void {
  go(nextRoute(readRoute(), patch), how);
}

function go(r: Route, how: "push" | "replace"): void {
  applyRoute(r);
  write(r, how);
}

/** Адрес догоняет выбор и вид без новой записи в истории (выбор метки, переключатель вида). */
export function syncUrl(): void {
  if (applying || !parseRoute(location.search).caseId) return;
  write(readRoute(), "replace");
}

export function goSection(section: Section): void {
  const w = useWorkspace.getState();
  if (section === w.section) return;
  navigate({ section, view: viewOf(w, section), cell: section === "versions" ? w.cell : null }, "push");
}

/** Другой вид того же раздела («План / 3D», «Список / Схема связей»): адрес меняется без новой записи в истории. */
export function setView(section: Section, view: string): void {
  navigate({ section, view, cell: section === "versions" ? useWorkspace.getState().cell : null }, "replace");
}

/** «Открыть в сцене»: полноценная сцена с объектом, версией и моментом; back — подпись кнопки возврата. */
export function openInScene(target: { sel?: string | null; h?: string | null; t?: number | null }, back?: string): void {
  const w = useWorkspace.getState();
  if (back) {
    const el = scroller(w.section);
    w.setReturn({ label: back, route: readRoute(), scroll: el?.scrollTop ?? 0, inspector: useInspector.getState().item });
  }
  go(sceneRoute(readRoute(), target), "push");
}

/** «Вернуться к проверке H2»: та же ячейка, тот же вид, та же прокрутка и та же панель. */
export function returnBack(): void {
  const w = useWorkspace.getState();
  const r = w.returnTo;
  if (!r) return;
  w.setReturn(null);
  w.saveScroll(r.route.section, r.scroll);
  navigate(r.route, "push");
  restorePanel(r);
}

/** Панель после возврата: то, что было открыто (кроме фрагмента плана при возврате к ячейке матрицы). */
export function restorePanel(r: ReturnPoint): void {
  const item = panelOnReturn(r.inspector, r.route);
  if (item) useInspector.getState().open(item);
}

/** Выбрать объект и открыть его карточку в панели (явное действие человека). */
export function inspect(id: string, from?: InspectorItem | null): void {
  useScene.getState().select(id);
  useInspector.getState().open({ kind: "object", id }, { from });
}

/** Другое дело: ни выбор, ни версия, ни панель, ни возврат из прошлого дела не переносятся. */
export function resetCase(): void {
  applying = true;
  try {
    clearStores();
  } finally {
    applying = false;
  }
}

function clearStores(): void {
  const s = useScene.getState();
  s.setPlaying(false);
  s.select(null);
  s.hover(null);
  s.selectHypothesis(null);
  s.setT(null);
  s.setVersionEvent(null);
  s.clearExperts();
  s.setFps(null);
  useWorkspace.getState().reset();
  useInspector.getState().clear();
  useBoard.getState().reset();
  useAnalysis.getState().reset();
}
