// Шапка: марка «Нить», путь «Реестр дел › Лаборатория 305» (дело переключается здесь же) и состояние ИИ.
// Состояние ИИ — одной короткой строкой; модели ролей — в подсказке: это справка, а не рабочий инструмент.
import { useEffect, useRef, useState } from "react";
import { usePrefs, type Region } from "../state/prefs.ts";
import type { CaseSummary, Health } from "../types/generated";
import { RegionFlag } from "./RegionFlag.tsx";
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

/** Список стандартов с флагами. Свой, а не <select>: в пунктах нативного списка картинок не бывает. Клавиатура — как у списка:
 *  ↓/↑ открывают и ходят по пунктам, Enter и пробел выбирают, Esc закрывает и возвращает фокус на кнопку. */
function RegionPicker() {
  const { region, setRegion } = usePrefs();
  const info = REGION_INFO[region];
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState<Region>(region);
  const box = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);
  useEffect(() => {
    if (open) box.current?.querySelector<HTMLElement>(`[role=option][data-region="${active}"]`)?.focus();
  }, [open, active]);

  const show = (at: Region = region) => {
    setActive(at);
    setOpen(true);
  };
  const choose = (r: Region) => {
    setRegion(r);
    setOpen(false);
    btn.current?.focus();
  };
  const step = (d: number) => setActive(REGION_ORDER[(REGION_ORDER.indexOf(active) + d + REGION_ORDER.length) % REGION_ORDER.length]);
  const onList = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      step(e.key === "ArrowDown" ? 1 : -1);
    } else if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      setActive(REGION_ORDER[e.key === "Home" ? 0 : REGION_ORDER.length - 1]);
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      choose(active);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      btn.current?.focus();
    } else if (e.key === "Tab") setOpen(false);
  };

  return (
    <div className="mast-region" ref={box}>
      <span className="label" id="region-label">
        Стандарт
      </span>
      <button
        ref={btn}
        type="button"
        className="region-btn"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls="region-list"
        aria-labelledby="region-label region-current"
        title={`Метки улик, единицы и форма отчёта: ${info.name}, ${info.form}`}
        onClick={() => (open ? setOpen(false) : show())}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            show();
          }
        }}
        data-testid="region"
        data-region={region}
      >
        <RegionFlag region={region} />
        <span id="region-current">{info.short}</span>
        <span className="region-caret" aria-hidden="true" />
      </button>
      {open && (
        <ul className="region-list" id="region-list" role="listbox" aria-label="Стандарт региона" onKeyDown={onList} data-testid="region-list">
          {REGION_ORDER.map((r) => (
            <li
              key={r}
              role="option"
              tabIndex={-1}
              aria-selected={r === region}
              data-region={r}
              onClick={() => choose(r)}
              onPointerMove={() => r !== active && setActive(r)}
            >
              <RegionFlag region={r} />
              <b>{REGION_INFO[r].short}</b>
              <span className="region-name">{REGION_INFO[r].name}</span>
              <span className="region-tick" aria-hidden="true" />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Стандарт региона и тема: действуют сразу на всё — метки улик, единицы на плане, форму отчёта, цвета. */
function Prefs() {
  const { theme, setTheme } = usePrefs();
  return (
    <div className="mast-prefs">
      <RegionPicker />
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
