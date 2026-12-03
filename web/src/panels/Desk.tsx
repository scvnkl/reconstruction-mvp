// Нижняя выдвижная панель рабочего экрана: шкала времени, эксперт, показания, матрица версий, что проверить, отчёт.
// Свёрнута — видна только строка вкладок; клик по открытой вкладке сворачивает.
import { useEffect, useState } from "react";
import { Tracks } from "../timeline/Tracks";
import type { CaseState, CaseView } from "../types/generated";
import { SourceSheet } from "../ui/SourceSheet";
import { useDesk, type DeskTab } from "./desk";
import { ExpertPanel } from "./ExpertPanel";
import { MatrixPanel, NextChecksPanel } from "./MatrixPanel";
import { ReportPanel } from "./ReportPanel";
import { StatementsPanel } from "./StatementsPanel";
import "./panels.css";

const TABS: [DeskTab, string][] = [
  ["timeline", "Шкала времени"],
  ["expert", "Эксперт"],
  ["statements", "Показания"],
  ["matrix", "Матрица версий"],
  ["next", "Что проверить"],
  ["report", "Отчёт"],
];

export function Desk({ view, onState }: { view: CaseView; onState: (fn: (s: CaseState) => CaseState) => void }) {
  const tab = useDesk((s) => s.tab);
  const setTab = useDesk((s) => s.setTab);
  const c = view.case;
  const state = view.state;
  // Открытые однажды панели остаются смонтированными (скрытыми): черновик показаний не теряется при переключении.
  const [seen, setSeen] = useState<DeskTab[]>([]);
  useEffect(() => {
    if (tab && !seen.includes(tab)) setSeen((all) => [...all, tab]);
  }, [tab, seen]);
  useEffect(() => setSeen([]), [c.id]);
  const show = (id: DeskTab) => (tab === id || seen.includes(id)) && (
    <div key={id} className="desk-panel" role="tabpanel" id={`desk-panel-${id}`} aria-labelledby={`desk-tab-${id}`} hidden={tab !== id}>
      {id === "timeline" && <Tracks c={c} hypotheses={state.hypotheses} />}
      {id === "expert" && <ExpertPanel c={c} />}
      {id === "statements" && <StatementsPanel c={c} state={state} onState={onState} />}
      {id === "matrix" && <MatrixPanel c={c} state={state} onState={onState} />}
      {id === "next" && <NextChecksPanel c={c} state={state} />}
      {id === "report" && <ReportPanel caseId={c.id} state={state} />}
    </div>
  );
  return (
    <section className="desk" data-open={tab !== null} aria-label="Рабочие панели">
      <div className="desk-tabs" role="tablist" aria-label="Рабочие панели">
        {TABS.map(([id, label], i) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`desk-tab-${id}`}
            aria-selected={tab === id}
            aria-controls={tab === id || seen.includes(id) ? `desk-panel-${id}` : undefined}
            tabIndex={tab === id || (tab === null && i === 0) ? 0 : -1}
            onClick={() => setTab(tab === id ? null : id)}
            onKeyDown={(e) => {
              if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
              const next = TABS[(i + (e.key === "ArrowRight" ? 1 : TABS.length - 1)) % TABS.length][0];
              setTab(next);
              document.getElementById(`desk-tab-${next}`)?.focus();
            }}
            data-testid={`desk-${id}`}
          >
            {label}
            {id === "statements" && state.clarifications.length > 0 && <span className="desk-count num">{state.clarifications.length}</span>}
            {id === "matrix" && state.hypotheses.length > 0 && <span className="desk-count num">{state.hypotheses.length}</span>}
          </button>
        ))}
        {tab && (
          <button type="button" className="desk-close" onClick={() => setTab(null)} aria-label="Свернуть панель" title="Свернуть">
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M3 6l5 5 5-5" />
            </svg>
          </button>
        )}
      </div>
      {TABS.map(([id]) => show(id))}
      <SourceSheet c={c} />
    </section>
  );
}
