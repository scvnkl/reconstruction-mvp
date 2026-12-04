// Оболочка: вход в дело (список и атлас) и рабочий экран (доска и опись слева, сцена справа).
// Дело в адресе (?case=…), назад и вперёд в браузере работают. Переход между экранами — затемнение и наезд.
import { useCallback, useEffect, useState } from "react";
import { api } from "../api/client";
import { SceneView } from "../scene/SceneView";
import type { CaseState, CaseSummary, CaseView, Health } from "../types/generated";
import { Desk } from "../panels/Desk";
import { useDesk } from "../panels/desk";
import { CaseBrief } from "./CaseBrief";
import { StartScreen } from "./StartScreen";
import { TopBar } from "./TopBar";
import { ErrorBoundary } from "../ui/ErrorBoundary";
import { useScene } from "../state/scene";
import type { AtlasGo } from "./atlas.ts";
import { sceneTransition } from "./transitions";

const caseFromUrl = () => new URLSearchParams(location.search).get("case");

export function App() {
  const [cases, setCases] = useState<CaseSummary[]>([]);
  const [views, setViews] = useState<Record<string, CaseView>>({});
  const [current, setCurrent] = useState<string | null>(caseFromUrl);
  const [health, setHealth] = useState<Health | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (id: string) => {
    const v = await api.getCase(id);
    setViews((all) => ({ ...all, [id]: v }));
    return v;
  }, []);

  /** Решение на доске (нить, раскладка) уже записано сервером: обновляем копию дела, её видят доска и сцена. */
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

  useEffect(() => {
    const onPop = () => sceneTransition(() => setCurrent(caseFromUrl()));
    addEventListener("popstate", onPop);
    return () => removeEventListener("popstate", onPop);
  }, []);

  const go = useCallback(
    async (id: string | null) => {
      if (id === current) return;
      if (id && !views[id]) await load(id).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
      history.pushState(null, "", id ? `?case=${encodeURIComponent(id)}` : location.pathname);
      await sceneTransition(() => {
        setCurrent(id);
        useDesk.getState().setTab(null);
      });
    },
    [current, views, load],
  );

  /** Выбор в этюде «Атласа»: открыть дело и встать туда, куда ведёт выбор (материал, момент, вкладка). */
  const goAtlas = useCallback(
    async (id: string, g: AtlasGo) => {
      await go(id);
      const scene = useScene.getState();
      const desk = useDesk.getState();
      if (g.kind === "select") {
        scene.select(g.id);
        if (g.tab) desk.setTab(g.tab);
      } else if (g.kind === "time") {
        scene.setPlaying(false);
        scene.setT(g.t);
        if (g.objectId) scene.select(g.objectId);
        desk.setTab("timeline");
      } else desk.setTab(g.tab);
    },
    [go],
  );

  useEffect(() => {
    document.title = current && views[current] ? `${views[current].case.title}: Нить` : "Нить";
  }, [current, views]);

  const view = current ? views[current] : null;
  return (
    <div className="shell">
      <TopBar cases={cases} caseId={current} title={view?.case.title ?? null} health={health} onHome={() => go(null)} onOpen={go} />
      {current ? (
        view ? (
          <>
            <div className="workbench">
              <CaseBrief view={view} onState={patchState} />
              <section className="workbench-scene" aria-label="Сцена">
                <ErrorBoundary where="scene">
                  <SceneView view={view} />
                </ErrorBoundary>
              </section>
            </div>
            <ErrorBoundary where="desk">
              <Desk view={view} onState={patchState} />
            </ErrorBoundary>
          </>
        ) : (
          <main className="workbench-loading" aria-busy="true">
            {error ? `Не удалось открыть дело: ${error}` : "Открываю дело…"}
          </main>
        )
      ) : (
        <StartScreen views={cases.map((c) => views[c.id]).filter(Boolean)} error={error} onOpen={go} onAtlas={goAtlas} />
      )}
    </div>
  );
}
