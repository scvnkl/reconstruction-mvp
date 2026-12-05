// Шапка: марка «Нить», путь «Реестр дел › Лаборатория 305» (дело переключается здесь же) и состояние ИИ.
// Состояние ИИ — одной короткой строкой; модели ролей — в подсказке: это справка, а не рабочий инструмент.
import { usePrefs } from "../state/prefs.ts";
import type { CaseSummary, Health } from "../types/generated";
import { REGION_INFO, REGION_ORDER } from "./regions.ts";

type RoleState = { provider?: string; model?: string; available?: boolean };
type LlmState = RoleState & { mode?: string; roles?: Record<string, RoleState> };

const ROLE_LABEL: Record<string, string> = { bpa: "брызги", chem: "химия", parse: "показания", detective: "детектив" };

const roleState = (llm: LlmState, r: RoleState) =>
  llm.mode === "off" || r.provider === "off" ? "выключена" : llm.mode === "cache" ? "ответы из кэша" : r.available ? "доступна" : "недоступна";

/** Подробно, для подсказки: «Модель ИИ qwen3:8b: доступна · детектив — qwen-3-6-plus: доступна». */
export function modelStatus(health: Health | null): string {
  const llm = health?.llm as LlmState | undefined;
  if (!llm) return "Сервер недоступен";
  const roles = Object.entries(llm.roles ?? {}).map(([role, r]) => ` · ${ROLE_LABEL[role] ?? role} — ${r.model ?? ""}: ${roleState(llm, r)}`);
  return `Модель ИИ ${llm.model ?? ""}: ${roleState(llm, llm)}${roles.join("")}`;
}

/** Коротко, в шапку: режим работы ИИ без названий моделей. */
function modelShort(health: Health | null): string {
  const llm = health?.llm as LlmState | undefined;
  if (!llm) return "Сервер недоступен";
  if (llm.mode === "off") return "ИИ выключен: работа вручную";
  if (llm.mode === "cache") return "ИИ: ответы из кэша";
  const roles = Object.values(llm.roles ?? {});
  if (!roles.length) return llm.available ? "ИИ доступен" : "ИИ недоступен";
  const up = roles.filter((r) => r.available).length;
  return up === roles.length ? "ИИ доступен" : `ИИ: доступно ролей ${up} из ${roles.length}`;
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
      <button type="button" className="brand" onClick={onHome} aria-label="Нить: к реестру дел">
        <span className="brand-mark" aria-hidden="true" />
        Нить
      </button>
      <nav className="crumbs" aria-label="Путь">
        <ol>
          <li>
            {caseId ? (
              <button type="button" className="crumb" onClick={onHome} data-testid="crumb-registry">
                Реестр дел
              </button>
            ) : (
              <span className="crumb" aria-current="page">
                Реестр дел
              </span>
            )}
          </li>
          {caseId && (
            <li>
              <label className="case-switch">
                <span className="visually-hidden">Дело</span>
                <select value={caseId} onChange={(e) => onOpen(e.target.value)} data-testid="case" aria-current="page">
                  {cases.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.title}
                    </option>
                  ))}
                  {!cases.some((c) => c.id === caseId) && <option value={caseId}>{title ?? caseId}</option>}
                </select>
              </label>
            </li>
          )}
        </ol>
      </nav>
      <p className="mast-end label" title={modelStatus(health)} data-testid="model-status">
        {modelShort(health)}
      </p>
      <Prefs />
    </header>
  );
}

/** Стандарт региона и тема: действуют сразу на всё — метки улик, единицы на плане, форму отчёта, цвета. */
function Prefs() {
  const { theme, region, setTheme, setRegion } = usePrefs();
  const info = REGION_INFO[region];
  return (
    <div className="mast-prefs">
      <label className="mast-region" title={`Метки улик, единицы и форма отчёта: ${info.name}, ${info.form}`}>
        <span className="label">Стандарт</span>
        <select value={region} onChange={(e) => setRegion(e.target.value as typeof region)} data-testid="region">
          {REGION_ORDER.map((r) => (
            <option key={r} value={r}>
              {REGION_INFO[r].short}
            </option>
          ))}
        </select>
      </label>
      <button
        type="button"
        className="mast-theme"
        onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
        aria-pressed={theme === "dark"}
        data-testid="theme"
        title={theme === "dark" ? "Включить светлую тему" : "Включить тёмную тему"}
      >
        <span aria-hidden="true" className={`mast-theme-icon mast-theme-icon--${theme}`} />
        {theme === "dark" ? "Тёмная" : "Светлая"}
      </button>
    </div>
  );
}
