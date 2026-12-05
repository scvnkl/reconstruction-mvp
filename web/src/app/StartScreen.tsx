// Вход в дело (версия «Протокол»): реестр дел и схема места происшествия выбранного дела — чертёж по данным дела.
// Номер метки на схеме — вход в дело сразу с этой уликой: номер переезжает на план дела, а оттуда — в 3D.
// Под схемой — с чего начать: три входа из atlas.ts открывают дело там, куда ведут (материал, момент, проба).
// Ниже показательных — свои дела и «Новое дело из скана» (задание 21): их можно удалить, показательные — нет.
import { useState } from "react";
import { flushSync } from "react-dom";
import type { CaseView, ScanImportResponse } from "../types/generated";
import { type AtlasGo, etudesFor } from "./atlas.ts";
import { NewCase } from "./NewCase";
import { plural } from "./ru";
import { evidenceMarkers } from "../scene/caseGeometry.ts";
import { SitePlan } from "./SitePlan";

function facts(v: CaseView, own = false): string {
  const c = v.case;
  // у дела из скана комнату уже описывает summary, а материалов ещё нет
  if (own && c.sources.length === 0) return "материалов пока нет";
  // своё дело: пока только материалы и метки улик (задание 22)
  if (own)
    return [
      plural(c.sources.length, ["материал", "материала", "материалов"]),
      plural(evidenceMarkers(c).length, ["метка улики", "метки улик", "меток улик"]),
    ].join(", ");
  return [
    plural(c.sources.length, ["материал", "материала", "материалов"]),
    plural(c.stains.length, ["пятно", "пятна", "пятен"]),
    plural(c.statements.length, ["показание", "показания", "показаний"]),
  ].join(", ");
}

/** С чего начать по делу: три входа из «Атласа» (atlas.ts) — где сходится больше всего нитей, самый длинный пропуск, первая проба. */
function Leads({ view, onGo }: { view: CaseView; onGo: (id: string, g: AtlasGo) => void }) {
  // у дела из скана нет наблюдений и проб: подсказки «с чего начать» пустые, их не показываем
  const c = view.case;
  if (c.sources.length === 0 || (c.observations.length === 0 && c.samples.length === 0 && c.statements.length === 0)) return null;
  const [board, film, scope] = etudesFor(view);
  const gap = film.options.find((o) => o.code === "––") ?? film.options[0];
  const rows = [
    { what: "Больше всего связей", option: board.options[0] },
    { what: "Самый длинный пропуск", option: gap },
    { what: "Пробы для химика", option: scope.options[0] },
  ].filter((r): r is { what: string; option: NonNullable<typeof gap> } => !!r.option);
  if (rows.length === 0) return null;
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
  own = new Set<string>(),
  error,
  onOpen,
  onAtlas,
  onCreated,
  onDelete,
}: {
  views: CaseView[];
  own?: Set<string>;
  error: string | null;
  onOpen: (id: string, sel?: string) => void;
  onAtlas: (id: string, g: AtlasGo) => void;
  onCreated?: (r: ScanImportResponse) => Promise<void>;
  onDelete?: (id: string) => Promise<void>;
}) {
  // удаление в два нажатия: первое спрашивает, второе удаляет
  const [confirmDel, setConfirmDel] = useState<string | null>(null);
  const demo = views.filter((v) => !own.has(v.case.id));
  const mine = views.filter((v) => own.has(v.case.id));
  const row = (v: CaseView, i: number, isOwn: boolean) => (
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
        <span className="case-code code">{isOwn ? "Своё дело" : v.case.id.toUpperCase()}</span>
        <span className="case-title">{v.case.title}</span>
        <span className="case-summary">{v.case.summary}</span>
        <span className="case-facts label">{facts(v, isOwn)}</span>
        <span className="case-open">Открыть дело</span>
      </button>
      {isOwn && onDelete && (
        <button
          type="button"
          className="case-delete"
          data-testid="case-delete"
          onClick={() => (confirmDel === v.case.id ? void onDelete(v.case.id).then(() => setConfirmDel(null)) : setConfirmDel(v.case.id))}
          onBlur={() => setConfirmDel((c) => (c === v.case.id ? null : c))}
        >
          {confirmDel === v.case.id ? "Удалить насовсем?" : "Удалить дело"}
        </button>
      )}
    </li>
  );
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
          <ul className="case-list">{demo.map((v, i) => row(v, i, false))}</ul>
          {demo[0] && <p className="disclaimer">{demo[0].case.disclaimer}</p>}
          {(mine.length > 0 || onCreated) && (
            <div className="own-cases">
              <h2 className="own-title">Свои дела</h2>
              {mine.length > 0 ? (
                <ul className="case-list">{mine.map((v, i) => row(v, i, true))}</ul>
              ) : (
                <p className="own-empty">Своих дел пока нет. Показательные дела не меняются — материалы добавляются только в свои.</p>
              )}
              {onCreated && <NewCase onCreated={onCreated} onOpen={(id) => onOpen(id)} />}
            </div>
          )}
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
            <p className="site-hint">
              {evidenceMarkers(c).length > 0
                ? "Нажмите номер метки — дело откроется с этой уликой на плане."
                : "Меток пока нет: это комната из скана. Откройте дело, чтобы осмотреть её и отметить улики на плане."}
            </p>
            <Leads view={atlasView} onGo={onAtlas} />
          </section>
        )}
      </div>
    </main>
  );
}
