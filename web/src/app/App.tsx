// Оболочка: реестр дел и рабочее место внутри дела (четыре раздела и контекстная панель).
// Где человек работает — в адресе (?case=…&s=…&v=…&sel=…&h=…&t=…&cell=…): «Назад» браузера ведёт туда же,
// куда кнопка возврата. Переход между экранами — затемнение и наезд; выбранная метка переезжает.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api/client";
import type { CaseState, CaseSummary, CaseView, Health, ScanImportResponse } from "../types/generated";
import { useInspector } from "../state/inspector";
import { EMPTY_ROUTE, isReturnPoint, parseRoute, routeSearch, type Route } from "../state/route.ts";
import { useScene } from "../state/scene";
import { useWorkspace } from "../state/workspace";
import { CaseWorkspace } from "../workspace/CaseWorkspace";
import type { AtlasGo } from "./atlas.ts";
import { applyRoute, resetCase, restorePanel, syncUrl } from "./navigate";
import { StartScreen } from "./StartScreen";
import { TopBar } from "./TopBar";
import { sceneTransition } from "./transitions";

export function App() {
  const [cases, setCases] = useState<CaseSummary[]>([]);
  const [views, setViews] = useState<Record<string, CaseView>>({});
  const [current, setCurrent] = useState<string | null>(() => {
    // первый вход по ссылке: раздел, вид, выбор, версия и момент — из адреса
    const r = parseRoute(location.search);
    if (r.caseId) applyRoute(r);
    return r.caseId;
  });
  const currentRef = useRef(current);
  currentRef.current = current;
  const [health, setHealth] = useState<Health | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (id: string) => {
    const v = await api.getCase(id);
    setViews((all) => ({ ...all, [id]: v }));
    return v;
  }, []);

  /** Решение эксперта (связь, раскладка, уточнение) уже записано сервером: обновляем копию дела. */
  const patchState = useCallback(
    (fn: (s: CaseState) => CaseState) => {
      if (!current) return;
      setViews((all) => (all[current] ? { ...all, [current]: { ...all[current], state: fn(all[current].state) } } : all));
    },
    [current],
  );

  useEffect(() => {
    api.health().then(setHealth).catch(() => setHealth(null));
    api
      .listCases()
      .then(async (list) => {
        setCases(list);
        await Promise.all(list.map((c) => load(c.id)));
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, [load]);

  // «Назад» и «Вперёд» браузера: другое дело — с чистого листа, то же дело — раздел, вид, выбор и ячейка из адреса
  useEffect(() => {
    const onPop = () => {
      const r = parseRoute(location.search);
      const w = useWorkspace.getState();
      const back = w.returnTo;
      // вернулись туда, откуда уходили в сцену: та же прокрутка и та же панель, что у кнопки возврата
      if (back && isReturnPoint(back.route, r)) {
        w.saveScroll(r.section, back.scroll);
        w.setReturn(null);
        applyRoute(r);
        restorePanel(back);
        return;
      }
      if (r.caseId !== currentRef.current)
        void sceneTransition(() => {
          setCurrent(r.caseId);
          resetCase();
          if (r.caseId) applyRoute(r);
        });
      else if (r.caseId) applyRoute(r);
    };
    addEventListener("popstate", onPop);
    return () => removeEventListener("popstate", onPop);
  }, []);

  // выбор метки и версии догоняют адрес без новой записи в истории
  useEffect(
    () =>
      useScene.subscribe((s, prev) => {
        if (s.selectedId !== prev.selectedId || s.selectedHypothesisId !== prev.selectedHypothesisId) syncUrl();
      }),
    [],
  );

  /** Открыть дело (или реестр). sel — сразу выбрать объект и открыть его карточку: с плана реестра. */
  const go = useCallback(
    async (id: string | null, at?: Partial<Route>) => {
      if (id === current && !at) return;
      if (id && !views[id]) await load(id).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
      const r: Route = { ...EMPTY_ROUTE, ...at, caseId: id };
      history.pushState(null, "", routeSearch(r) || location.pathname);
      await sceneTransition(() => {
        setCurrent(id);
        resetCase();
        if (!id) return;
        applyRoute(r);
        if (r.sel) useInspector.getState().open({ kind: "object", id: r.sel });
      });
    },
    [current, views, load],
  );

  /** Выбор в «С чего начать»: открыть дело там, куда ведёт выбор (объект, момент, экспертиза, что проверить). */
  const goAtlas = useCallback(
    async (id: string, g: AtlasGo) => {
      if (g.kind === "select") {
        if (g.tab === "expert") await go(id, { section: "materials", view: "expert", sel: g.id });
        else await go(id, { sel: g.id });
      } else if (g.kind === "time") {
        await go(id, { section: "place", t: Math.round(g.t), sel: g.objectId ?? null });
        useWorkspace.getState().setTimelineOpen(true);
      } else if (g.tab === "next") await go(id, { section: "versions", view: "next" });
      else if (g.tab === "expert") await go(id, { section: "materials", view: "expert" });
      else {
        await go(id, { section: "place" });
        useWorkspace.getState().setTimelineOpen(true);
      }
    },
    [go],
  );

  useEffect(() => {
    document.title = current && views[current] ? `${views[current].case.title}: Нить` : "Нить";
  }, [current, views]);

  // свои дела (задание 21): созданное из скана сразу в реестре, удалённое — сразу из него
  const own = useMemo(() => new Set(cases.filter((c) => c.own).map((c) => c.id)), [cases]);
  const onCreated = useCallback(
    async (r: ScanImportResponse) => {
      await load(r.case.id);
      setCases((all) => [...all.filter((c) => c.id !== r.case.id), r.case]);
    },
    [load],
  );
  const onDelete = useCallback(async (id: string) => {
    await api.deleteCase(id);
    setCases((all) => all.filter((c) => c.id !== id));
    setViews((all) => {
      const { [id]: _gone, ...rest } = all;
      void _gone;
      return rest;
    });
  }, []);

  const view = current ? views[current] : null;
  const reload = useCallback(() => (current ? load(current) : Promise.resolve(null)), [current, load]);
  return (
    <div className="shell">
      <TopBar cases={cases} caseId={current} title={view?.case.title ?? null} health={health} onHome={() => go(null)} onOpen={(id) => go(id)} />
      {current ? (
        view ? (
          <CaseWorkspace key={view.case.id} view={view} onState={patchState} own={own.has(view.case.id)} reload={reload} />
        ) : (
          <main className="workbench-loading" aria-busy="true">
            {error ? `Не удалось открыть дело: ${error}` : "Открываю дело…"}
          </main>
        )
      ) : (
        <StartScreen
          views={cases.map((c) => views[c.id]).filter(Boolean)}
          own={own}
          error={error}
          onOpen={(id, sel) => go(id, sel ? { sel } : undefined)}
          onAtlas={goAtlas}
          onCreated={onCreated}
          onDelete={onDelete}
        />
      )}
    </div>
  );
}
