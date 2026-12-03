// Шапка досье: марка «нить.» ведёт к списку дел, переключатель дела, состояние модели ИИ.
import type { CaseSummary, Health } from "../types/generated";

type RoleState = { provider?: string; model?: string; available?: boolean };
type LlmState = RoleState & { mode?: string; roles?: Record<string, RoleState> };

const ROLE_LABEL: Record<string, string> = { bpa: "брызги", chem: "химия", parse: "показания", detective: "детектив" };

/** «Модель ИИ qwen3:8b: доступна · детектив — qwen3-max: доступна». У роли со своей моделью — своё состояние. */
function modelStatus(health: Health | null): string {
  const llm = health?.llm as LlmState | undefined;
  if (!llm) return "Сервер недоступен";
  const state = (r: RoleState) =>
    llm.mode === "off" || r.provider === "off" ? "выключена" : llm.mode === "cache" ? "ответы из кэша" : r.available ? "доступна" : "недоступна";
  const roles = Object.entries(llm.roles ?? {}).map(([role, r]) => ` · ${ROLE_LABEL[role] ?? role} — ${r.model ?? ""}: ${state(r)}`);
  return `Модель ИИ ${llm.model ?? ""}: ${state(llm)}${roles.join("")}`;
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
