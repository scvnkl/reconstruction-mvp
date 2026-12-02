import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { api } from "./api/client";
import type { CaseView, Health } from "./types/generated";

// Каркас (задание 01): название дела и число материалов. Сцену, доску и панели добавляют задания 07–09.
function App() {
  const [view, setView] = useState<CaseView | null>(null);
  const [health, setHealth] = useState<Health | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.health().then(setHealth).catch(() => setHealth(null));
    api
      .listCases()
      .then((cases) => {
        const first = cases.find((c) => c.id === "lab-305") ?? cases[0];
        if (!first) throw new Error("дел не найдено");
        return api.getCase(first.id);
      })
      .then(setView)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, []);

  const c = view?.case;
  return (
    <main style={{ fontFamily: "system-ui, sans-serif", padding: 24, maxWidth: 720 }}>
      <h1 style={{ margin: 0 }}>Нить</h1>
      {error && <p role="alert">Не удалось загрузить дело: {error}</p>}
      {!c && !error && <p>Загрузка…</p>}
      {c && (
        <section data-testid="case">
          <h2>{c.title}</h2>
          <p>{c.summary}</p>
          <ul>
            <li>
              Материалов: <strong data-testid="sources-count">{c.sources.length}</strong>
            </li>
            <li>Наблюдений: {c.observations.length}</li>
            <li>Пятен крови: {c.stains.length}</li>
            <li>Показаний: {c.statements.length}</li>
          </ul>
          <p style={{ color: "#666", fontSize: 13 }}>{c.disclaimer}</p>
        </section>
      )}
      <footer style={{ color: "#666", fontSize: 13 }}>
        Модель: {health ? `${health.llm.model} (${health.llm.mode})` : "сервер недоступен"}
      </footer>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
