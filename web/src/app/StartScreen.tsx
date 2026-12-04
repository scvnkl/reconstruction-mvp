// Вход в дело (версия «Протокол»): реестр дел и схема места происшествия выбранного дела — чертёж по данным дела.
// Номер метки на схеме — вход в дело сразу с этой уликой: номер переезжает на план дела, а оттуда — в 3D.
// Под схемой — с чего начать: три входа из atlas.ts открывают дело там, куда ведут (материал, момент, проба).
import { useState } from "react";
import { flushSync } from "react-dom";
import type { CaseView } from "../types/generated";
import { type AtlasGo, etudesFor } from "./atlas.ts";
import { plural } from "./ru";
import { SitePlan } from "./SitePlan";

function facts(v: CaseView): string {
  const c = v.case;
  return [
    plural(c.sources.length, ["материал", "материала", "материалов"]),
    plural(c.stains.length, ["пятно", "пятна", "пятен"]),
    plural(c.statements.length, ["показание", "показания", "показаний"]),
  ].join(", ");
}

/** С чего начать по делу: три входа из «Атласа» (atlas.ts) — где сходится больше всего нитей, самый длинный пропуск, первая проба. */
function Leads({ view, onGo }: { view: CaseView; onGo: (id: string, g: AtlasGo) => void }) {
  const [board, film, scope] = etudesFor(view);
  const gap = film.options.find((o) => o.code === "––") ?? film.options[0];
  const rows: { what: string; option: (typeof gap) }[] = [
    { what: "Больше всего связей", option: board.options[0] },
    { what: "Самый длинный пропуск", option: gap },
    { what: "Пробы для химика", option: scope.options[0] },
  ];
  return (
    <dl className="leads">
      {rows.map(({ what, option }) => (
        <div key={what} className="lead">
          <dt className="label">{what}</dt>
          <dd>
            <span className="lead-value">
              {option.label}
              {option.noteLabel && <span className="lead-note">{option.noteLabel}</span>}
            </span>
            {option.go && (
              <button type="button" className="btn btn--quiet lead-go" onClick={() => onGo(view.case.id, option.go!)} data-testid="atlas-go">
                {GO_LABEL[option.go.kind]}
              </button>
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}

const GO_LABEL: Record<AtlasGo["kind"], string> = { select: "Показать в деле", time: "Перейти к моменту", tab: "Открыть в деле" };

export function StartScreen({
  views,
  error,
  onOpen,
  onAtlas,
}: {
  views: CaseView[];
  error: string | null;
  onOpen: (id: string, sel?: string) => void;
  onAtlas: (id: string, g: AtlasGo) => void;
}) {
  // «Атлас» показывает дело, на которое смотрят в списке (наведение, фокус); по умолчанию — первое
  const [atlasCase, setAtlasCase] = useState<string | null>(null);
  // номер, по которому нажали: он и переезжает в дело
  const [picked, setPicked] = useState<string | null>(null);
  const atlasView = views.find((v) => v.case.id === atlasCase) ?? views[0] ?? null;
  const c = atlasView?.case ?? null;
  return (
    <main className="start">
      <div className="intro">
        <h1 id="start-title">Реестр дел</h1>
        <p className="deck">Алгоритмы считают, ИИ объясняет, эксперт решает.</p>
      </div>
      <div className="start-grid">
        <section className="cases" aria-labelledby="start-title">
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
                  <span className="case-code code">{v.case.id.toUpperCase()}</span>
                  <span className="case-title">{v.case.title}</span>
                  <span className="case-summary">{v.case.summary}</span>
                  <span className="case-facts label">{facts(v)}</span>
                  <span className="case-open">Открыть дело</span>
                </button>
              </li>
            ))}
          </ul>
          {views[0] && <p className="disclaimer">{views[0].case.disclaimer}</p>}
        </section>
        {atlasView && c && (
          <section className="site" aria-labelledby="site-title">
            <figure className="site-sheet">
              <SitePlan
                c={c}
                draw
                travel
                selectedId={picked}
                onPick={(id) => {
                  flushSync(() => setPicked(id));
                  onOpen(c.id, id);
                }}
                label={`Схема места происшествия: ${c.title}. Нажмите номер метки — дело откроется с этой уликой`}
              />
              <figcaption className="site-stamp">
                <span id="site-title" className="site-stamp-title">Схема места происшествия</span>
                <span className="code">{c.id.toUpperCase()}</span>
                <span>{c.title}</span>
                <span className="num">
                  {(c.roomMm.width / 1000).toFixed(2).replace(".", ",")} × {(c.roomMm.depth / 1000).toFixed(2).replace(".", ",")} м
                </span>
              </figcaption>
            </figure>
            <p className="site-hint">Нажмите номер метки — дело откроется с этой уликой на плане.</p>
            <Leads view={atlasView} onGo={onAtlas} />
          </section>
        )}
      </div>
    </main>
  );
}
