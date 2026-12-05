// Рабочее место внутри дела: четыре постоянных раздела, одно основное занятие на экран, контекстная панель справа.
// Разделы после первого открытия остаются смонтированными (скрытыми): переход не сбрасывает ни выбор, ни расчёты,
// ни черновики. Прокрутка каждого раздела запоминается и возвращается.
import { useEffect, useLayoutEffect, useMemo, useState } from "react";
import { goSection, returnBack, setView } from "../app/navigate";
import { sceneTransition } from "../app/transitions";
import { CaseEditContext } from "../state/edit";
import { useInspector } from "../state/inspector";
import { SECTIONS, type MaterialsView, type Section, type VersionsView } from "../state/route.ts";
import { useWorkspace } from "../state/workspace";
import type { CaseState, CaseView } from "../types/generated";
import { ErrorBoundary } from "../ui/ErrorBoundary";
import { Inspector } from "../ui/Inspector";
import { MaterialsSection } from "./MaterialsSection";
import { PlaceSection, PlaceTools } from "./PlaceSection";
import { ReportSection } from "./ReportSection";
import { VersionsSection } from "./VersionsSection";
import "../panels/panels.css";
import "./workspace.css";

type OnState = (fn: (s: CaseState) => CaseState) => void;

const TITLE: Record<Section, string> = {
  place: "Место происшествия",
  materials: "Материалы дела",
  versions: "Версии",
  report: "Отчёт",
};

export function CaseWorkspace({ view, onState, own = false, reload }: { view: CaseView; onState: OnState; own?: boolean; reload?: () => Promise<unknown> }) {
  const c = view.case;
  // своё дело (задание 22): материалы и метки правятся, после правки дело перечитывается с сервера
  const edit = useMemo(() => ({ own, reload: reload ?? (async () => undefined) }), [own, reload]);
  const state = view.state;
  const section = useWorkspace((s) => s.section);
  const returnTo = useWorkspace((s) => s.returnTo);
  const open = useInspector((s) => s.item !== null);
  const [seen, setSeen] = useState<Section[]>([section]);
  useEffect(() => {
    if (!seen.includes(section)) setSeen((all) => [...all, section]);
  }, [section, seen]);

  // прокрутка раздела — как её оставили (или как была в момент «Открыть в сцене»)
  useLayoutEffect(() => {
    const el = document.querySelector<HTMLElement>(`[data-section-scroll="${section}"]`);
    if (el) el.scrollTop = useWorkspace.getState().scroll[section] ?? 0;
  }, [section]);

  const showReturn = returnTo !== null && returnTo.route.section !== section;

  return (
    <CaseEditContext.Provider value={edit}>
      <div className="ws" data-section={section} data-inspector-open={open || undefined} data-own={own || undefined}>
        <div className="ws-bar">
          <nav className="ws-nav" aria-label="Разделы дела">
            {SECTIONS.map((s) => (
              <button
                key={s}
                type="button"
                className="ws-tab"
                aria-current={section === s ? "page" : undefined}
                onClick={() => goSection(s)}
                data-testid={`section-${s}`}
              >
                {TITLE[s]}
                {s === "versions" && state.hypotheses.length > 0 && <span className="ws-count num">{state.hypotheses.length}</span>}
                {s === "materials" && <span className="ws-count num">{c.sources.length}</span>}
              </button>
            ))}
          </nav>
          {showReturn && (
            <button type="button" className="ws-return" onClick={returnBack} data-testid="return-back">
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path d="M10 3 5 8l5 5" />
              </svg>
              {returnTo.label}
            </button>
          )}
          <div className="ws-tools">
            {section === "place" && <PlaceTools c={c} />}
            {section === "materials" && <MaterialsTools />}
            {section === "versions" && <VersionsTools />}
          </div>
        </div>
        <div className="ws-body">
          <main className="ws-main" aria-label={TITLE[section]}>
            {seen.map((s) => (
              <div key={s} className={`ws-section ws-section--${s}`} data-section-scroll={s} hidden={s !== section}>
                <ErrorBoundary where={s}>
                  {s === "place" && <PlaceSection view={view} active={section === "place"} />}
                  {s === "materials" && <MaterialsSection view={view} onState={onState} />}
                  {s === "versions" && <VersionsSection view={view} onState={onState} />}
                  {s === "report" && <ReportSection view={view} />}
                </ErrorBoundary>
              </div>
            ))}
          </main>
          <Inspector c={c} state={state} onState={onState} />
        </div>
      </div>
    </CaseEditContext.Provider>
  );
}

/** Переключатель видов: один выбор из нескольких, со стрелками. */
export function Segmented<T extends string>({ label, value, options, onChange, testid }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void; testid: string }) {
  return (
    <div className="seg" role="radiogroup" aria-label={label}>
      {options.map(([v, text], i) => (
        <button
          key={v}
          type="button"
          role="radio"
          aria-checked={value === v}
          tabIndex={value === v ? 0 : -1}
          className="seg-btn"
          onClick={() => value !== v && onChange(v)}
          onKeyDown={(e) => {
            if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
            e.preventDefault();
            const group = e.currentTarget.parentElement;
            const next = options[(i + (e.key === "ArrowRight" ? 1 : options.length - 1)) % options.length][0];
            onChange(next);
            requestAnimationFrame(() => group?.querySelector<HTMLElement>(`[data-v="${next}"]`)?.focus());
          }}
          data-v={v}
          data-testid={`${testid}-${v}`}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

function MaterialsTools() {
  const v = useWorkspace((s) => s.materialsView);
  const set = (next: MaterialsView) => sceneTransition(() => setView("materials", next));
  const main: MaterialsView = v === "board" ? "board" : "list";
  return (
    <>
      <Segmented<MaterialsView>
        label="Вид материалов"
        value={main}
        options={[
          ["list", "Список"],
          ["board", "Схема связей"],
        ]}
        onChange={set}
        testid="view"
      />
      <span className="ws-tools-sep" aria-hidden="true" />
      <div className="ws-toolset" role="group" aria-label="Инструменты">
        <button type="button" className="ws-tool" aria-pressed={v === "statements"} onClick={() => set(v === "statements" ? "list" : "statements")} data-testid="tool-statements">
          Показания
        </button>
        <button type="button" className="ws-tool" aria-pressed={v === "expert"} onClick={() => set(v === "expert" ? "list" : "expert")} data-testid="tool-expert">
          Экспертизы
        </button>
      </div>
    </>
  );
}

function VersionsTools() {
  const v = useWorkspace((s) => s.versionsView);
  return (
    <Segmented<VersionsView>
      label="Вид версий"
      value={v}
      options={[
        ["matrix", "Матрица"],
        ["next", "Что проверить"],
      ]}
      onChange={(next) => setView("versions", next)}
      testid="view"
    />
  );
}
