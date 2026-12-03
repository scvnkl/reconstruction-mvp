// Оболочка: вход в дело (список и атлас) и рабочий экран (опись слева, сцена справа).
// Дело в адресе (?case=…), назад и вперёд в браузере работают. Переход между экранами — затемнение и наезд.
import { useCallback, useEffect, useState } from "react";
import { api } from "../api/client";
import { SceneView } from "../scene/SceneView";
import type { CaseSummary, CaseView, Health } from "../types/generated";
import { CaseBrief } from "./CaseBrief";
import { StartScreen } from "./StartScreen";
import { TopBar } from "./TopBar";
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
      await sceneTransition(() => setCurrent(id));
    },
    [current, views, load],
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
          <div className="workbench">
            <CaseBrief view={view} />
            <section className="workbench-scene" aria-label="Сцена">
              <SceneView view={view} />
            </section>
          </div>
        ) : (
          <main className="workbench-loading" aria-busy="true">
            {error ? `Не удалось открыть дело: ${error}` : "Открываю дело…"}
          </main>
        )
      ) : (
        <StartScreen views={cases.map((c) => views[c.id]).filter(Boolean)} error={error} onOpen={go} />
      )}
    </div>
  );
}
