import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { api } from "./api/client";
import { SceneView } from "./scene/SceneView";
import type { CaseView, Health } from "./types/generated";

// Раскладка 1366×768: доска слева (45 %, задание 08), сцена справа (55 %). Шкалу и панели добавляет задание 09.
function App() {
  const [view, setView] = useState<CaseView | null>(null);
  const [health, setHealth] = useState<Health | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.health().then(setHealth).catch(() => setHealth(null));
    const wanted = new URLSearchParams(location.search).get("case");
    api
      .listCases()
      .then((cases) => {
        const first = cases.find((c) => c.id === wanted) ?? cases.find((c) => c.id === "lab-305") ?? cases[0];
        if (!first) throw new Error("дел не найдено");
        return api.getCase(first.id);
      })
      .then(setView)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, []);

  const c = view?.case;
  const llm = health?.llm as { model?: string; mode?: string; available?: boolean } | undefined;
  return (
    <div style={{ display: "grid", gridTemplateRows: "36px 1fr", height: "100vh", background: "#070b12", color: "#e6f2ff", font: "13px system-ui, sans-serif" }}>
      <header style={{ display: "flex", gap: 16, alignItems: "center", padding: "0 12px", borderBottom: "1px solid #1b2a3d" }}>
        <strong style={{ letterSpacing: 1 }}>НИТЬ</strong>
        <span data-testid="case">{c ? c.title : error ? `Не удалось загрузить дело: ${error}` : "Загрузка…"}</span>
        <span style={{ marginLeft: "auto", color: "#8aa2bb" }}>
          Модель ИИ: {llm ? `${llm.model} — ${llm.mode === "off" ? "выкл" : llm.mode === "cache" ? "кэш" : llm.available ? "доступна" : "недоступна"}` : "сервер недоступен"}
        </span>
      </header>
      <div style={{ display: "grid", gridTemplateColumns: "45% 55%", minHeight: 0 }}>
        <section style={{ borderRight: "1px solid #1b2a3d", padding: 12, color: "#8aa2bb", overflow: "auto" }}>
          {c && (
            <>
              <p>Доска появится в задании 08.</p>
              <p data-testid="sources-count">Материалов: {c.sources.length}</p>
              <p style={{ fontSize: 12 }}>{c.disclaimer}</p>
            </>
          )}
        </section>
        <section style={{ minHeight: 0 }}>{view && <SceneView view={view} />}</section>
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
