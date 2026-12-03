// Шапка досье: марка «нить.» ведёт к списку дел, переключатель дела, состояние модели ИИ.
import type { CaseSummary, Health } from "../types/generated";

function modelStatus(health: Health | null): string {
  const llm = health?.llm as { model?: string; mode?: string; available?: boolean } | undefined;
  if (!llm) return "Сервер недоступен";
  const state = llm.mode === "off" ? "выключена" : llm.mode === "cache" ? "ответы из кэша" : llm.available ? "доступна" : "недоступна";
  return `Модель ИИ ${llm.model ?? ""}: ${state}`;
}

export function TopBar({
  cases,
  caseId,
  title,
  health,
  onHome,
  onOpen,
}: {
  cases: CaseSummary[];
  caseId: string | null;
  title: string | null;
  health: Health | null;
  onHome: () => void;
  onOpen: (id: string) => void;
}) {
  return (
    <header className="mast">
      <button type="button" className="brand" onClick={onHome} aria-label="Нить: к списку дел">
        <span className="knot" aria-hidden="true">
          ⌁
        </span>
        нить<span className="brand-dot">.</span>
      </button>
      <span className="mast-label label">Бюро реконструкции</span>
      {caseId && (
        <label className="case-switch">
          <span className="visually-hidden">Дело</span>
          <select value={caseId} onChange={(e) => onOpen(e.target.value)} data-testid="case">
            {cases.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title}
              </option>
            ))}
            {!cases.some((c) => c.id === caseId) && <option value={caseId}>{title ?? caseId}</option>}
          </select>
        </label>
      )}
      <p className="mast-end label">{modelStatus(health)}</p>
    </header>
  );
}
