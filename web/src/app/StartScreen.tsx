// Вход в дело: список дел и «Атлас улик» — три ASCII-этюда по выбранному делу. Выбор в этюде открывает дело
// там, куда он ведёт: материал на доске, момент на плеере, проба у химика (atlas.ts).
import { useMemo, useRef, useState } from "react";
import type { CaseView } from "../types/generated";
import { AsciiEtude, type AsciiEtudeHandle } from "./AsciiEtude";
import { type AtlasGo, etudesFor } from "./atlas.ts";
import { ETUDES } from "./etudes";
import { plural } from "./ru";

function facts(v: CaseView): string {
  const c = v.case;
  return [
    plural(c.sources.length, ["материал", "материала", "материалов"]),
    plural(c.stains.length, ["пятно", "пятна", "пятен"]),
    plural(c.statements.length, ["показание", "показания", "показаний"]),
  ].join(", ");
}

function Atlas({ view, onGo }: { view: CaseView | null; onGo: (id: string, g: AtlasGo) => void }) {
  const etudes = useMemo(() => (view ? etudesFor(view) : ETUDES), [view]);
  const [tab, setTab] = useState(0);
  const [picked, setPicked] = useState<number[]>(ETUDES.map(() => 0));
  const art = useRef<AsciiEtudeHandle>(null);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const etude = etudes[tab];
  const index = picked[tab];
  const choose = (i: number) => setPicked((p) => p.map((x, j) => (j === tab ? i : x)));
  const onTabKey = (e: React.KeyboardEvent, i: number) => {
    const n = etudes.length;
    const j = e.key === "ArrowRight" ? (i + 1) % n : e.key === "ArrowLeft" ? (i + n - 1) % n : e.key === "Home" ? 0 : e.key === "End" ? n - 1 : -1;
    if (j < 0) return;
    e.preventDefault();
    setTab(j);
    tabs.current[j]?.focus();
  };
  const option = etude.options[index];
  return (
    <section className="atlas" aria-labelledby="atlas-title">
      <h2 id="atlas-title" className="visually-hidden">
        Атлас улик
      </h2>
      <div className="atlas-tabs" role="tablist" aria-label="Этюды">
        {etudes.map((e, i) => (
          <button
            key={e.scene}
            ref={(b) => {
              tabs.current[i] = b;
            }}
            type="button"
            role="tab"
            id={`tab-${e.scene}`}
            aria-selected={i === tab}
            aria-controls="atlas-panel"
            tabIndex={i === tab ? 0 : -1}
            onClick={() => setTab(i)}
            onKeyDown={(ev) => onTabKey(ev, i)}
          >
            <span>0{i + 1}</span> {e.tab}
          </button>
        ))}
      </div>
      <div className="atlas-panel" id="atlas-panel" role="tabpanel" aria-labelledby={`tab-${etude.scene}`}>
        <figure className="atlas-figure">
          <div className="plate">
            <div className="rail label">
              <span>
                Табл. 0{tab + 1} / {etude.plate}
              </span>
              <span className="specimen">{view ? `Дело ${view.case.id}` : "Учебный образец"}</span>
            </div>
            <div className="drawing">
              <i className="reg tl" aria-hidden="true" />
              <i className="reg tr" aria-hidden="true" />
              <AsciiEtude ref={art} scene={etude.scene} index={index} onSelect={choose} legends={etude.legends} />
              <i className="reg bl" aria-hidden="true" />
              <i className="reg br" aria-hidden="true" />
            </div>
            <div className="rail lower label">
              <span>{etude.code}</span>
              <span className="scale" aria-hidden="true" />
            </div>
          </div>
          <figcaption>
            <span className="keycap" aria-hidden="true">
              ↔
            </span>
            {etude.gesture}
          </figcaption>
        </figure>
        <div className="atlas-side">
          <p className="section-label label">
            <span>{etude.label}</span>
            <span className="counter">{etude.count}</span>
          </p>
          <h3>{etude.title}</h3>
          <p className="description">{etude.description}</p>
          <div className="atlas-options" role="group" aria-label={etude.title}>
            {etude.options.map((x, i) => (
              <button
                key={x.code}
                type="button"
                aria-pressed={i === index}
                onClick={() => {
                  art.current?.pluck(i);
                  choose(i);
                }}
              >
                <span className="id">{x.code}</span>
                <span>{x.label}</span>
                <span className="mark" aria-hidden="true">
                  {i === index ? "↗" : ""}
                </span>
              </button>
            ))}
          </div>
          <div className="annotation" aria-live="polite" aria-atomic="true">
            <p className="note-head label">
              <span className="pencil" aria-hidden="true">
                ✎
              </span>
              {option.noteLabel}
            </p>
            <p className="note">{option.note}</p>
            {view && option.go && (
              <button type="button" className="btn atlas-go" onClick={() => onGo(view.case.id, option.go!)} data-testid="atlas-go">
                {GO_LABEL[option.go.kind]} ↗
              </button>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

const GO_LABEL: Record<AtlasGo["kind"], string> = { select: "Открыть в деле", time: "Поставить плеер сюда", tab: "Открыть в деле" };

export function StartScreen({ views, error, onOpen, onAtlas }: { views: CaseView[]; error: string | null; onOpen: (id: string) => void; onAtlas: (id: string, g: AtlasGo) => void }) {
  // «Атлас» показывает дело, на которое смотрят в списке (наведение, фокус); по умолчанию — первое
  const [atlasCase, setAtlasCase] = useState<string | null>(null);
  const atlasView = views.find((v) => v.case.id === atlasCase) ?? views[0] ?? null;
  return (
    <main className="start">
      <div className="intro">
        <div>
          <p className="eyebrow label">
            <span className="rule" aria-hidden="true" /> Учебные дела и этюды
          </p>
          <h1 id="start-title">
            Место <em>происшествия</em>
            <span className="brand-dot">.</span>
          </h1>
        </div>
        <p className="deck">Алгоритмы считают, ИИ объясняет, эксперт решает. Выберите дело или попробуйте этюд.</p>
      </div>
      <div className="start-grid">
        <section className="cases" aria-labelledby="cases-title">
          <p className="section-label label" id="cases-title">
            <span>Дела</span>
            <span className="counter">{plural(views.length, ["дело", "дела", "дел"])}</span>
          </p>
          {error && (
            <p className="start-error" role="alert">
              Не удалось загрузить дела: {error}. Проверьте, что сервер запущен.
            </p>
          )}
          {!error && views.length === 0 && <p className="start-loading">Загружаю дела…</p>}
          <ul className="case-list">
            {views.map((v, i) => (
              <li key={v.case.id} style={{ "--i": i } as React.CSSProperties} className="settle">
                <button
                  type="button"
                  className="case-row"
                  onClick={() => onOpen(v.case.id)}
                  onMouseEnter={() => setAtlasCase(v.case.id)}
                  onFocus={() => setAtlasCase(v.case.id)}
                  aria-current={atlasView?.case.id === v.case.id ? "true" : undefined}
                  data-open-case={v.case.id}
                >
                  <span className="case-code label">Дело {v.case.id}</span>
                  <span className="case-title">{v.case.title}</span>
                  <span className="case-summary">{v.case.summary}</span>
                  <span className="case-facts label">{facts(v)}</span>
                  <span className="case-open">Открыть дело ↗</span>
                </button>
              </li>
            ))}
          </ul>
          {views[0] && <p className="disclaimer">{views[0].case.disclaimer}</p>}
        </section>
        <Atlas view={atlasView} onGo={onAtlas} />
      </div>
    </main>
  );
}
