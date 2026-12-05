// Раздел «Материалы дела»: «Список» и «Схема связей» — два вида одних и тех же материалов; рядом инструменты
// «Показания» и «Экспертизы». Открытые однажды виды остаются смонтированными: черновик показаний и расчёты
// экспертизы не теряются при переключении. Экспертиза открывается из строки улики, из материала в панели
// и из карточки объекта — всегда с уже выбранным узором или пробой.
import { useEffect, useMemo, useState } from "react";
import { inspect, navigate } from "../app/navigate";
import { Board } from "../board/Board";
import { ExpertPanel } from "../panels/ExpertPanel";
import { StatementsPanel } from "../panels/StatementsPanel";
import { evidenceMarkers } from "../scene/caseGeometry.ts";
import { sourcesFor } from "../scene/sources";
import { ru } from "../scene/units.ts";
import { useCaseEdit } from "../state/edit";
import { useInspector } from "../state/inspector";
import type { MaterialsView } from "../state/route.ts";
import { sceneIdOf, useScene } from "../state/scene";
import { useWorkspace } from "../state/workspace";
import type { Case, CaseState, CaseView } from "../types/generated";
import { expertTargets } from "../ui/basis.ts";
import { SOURCE_TYPE } from "../ui/labels";
import { openSource } from "../ui/SourceChip";
import { startNewMark } from "./marking";
import { UploadZone } from "./UploadZone";

type OnState = (fn: (s: CaseState) => CaseState) => void;

const MARKER_KIND = { pattern: "следы крови", item: "предмет", sample: "проба" } as const;

export function MaterialsSection({ view, onState }: { view: CaseView; onState: OnState }) {
  const v = useWorkspace((s) => s.materialsView);
  const [seen, setSeen] = useState<MaterialsView[]>([v]);
  useEffect(() => {
    if (!seen.includes(v)) setSeen((all) => [...all, v]);
  }, [v, seen]);
  const c = view.case;
  return (
    <>
      {seen.map((x) => (
        <div key={x} className={`mat mat--${x}`} hidden={x !== v} data-testid={`materials-${x}`}>
          {x === "list" && <Inventory c={c} />}
          {x === "board" && <Board view={view} onState={onState} />}
          {x === "statements" && (
            <ToolPage title="Показания" lead="Утверждения из показаний разбирает ИИ или эксперт вручную; сервер сверяет каждое с материалами.">
              <StatementsPanel c={c} state={view.state} onState={onState} />
            </ToolPage>
          )}
          {x === "expert" && (
            <ToolPage title="Экспертизы" lead="Числа считает алгоритм: брызги крови — по узору, химия — по пробе. ИИ только толкует их со ссылками на материалы.">
              <ExpertPanel c={c} />
            </ToolPage>
          )}
        </div>
      ))}
    </>
  );
}

function ToolPage({ title, lead, children }: { title: string; lead: string; children: React.ReactNode }) {
  return (
    <section className="tool-page" aria-label={title}>
      <header className="tool-head">
        <h2>{title}</h2>
        <p className="muted">{lead}</p>
      </header>
      {children}
    </section>
  );
}

/** Открыть экспертизу по узору или пробе. */
export function openExpertFor(id: string) {
  navigate({ section: "materials", view: "expert", sel: id }, "push");
}

/** «Список»: улики с жёлтыми номерами (те же, что на плане, в 3D и на схеме связей) и опись материалов. */
function Inventory({ c }: { c: Case }) {
  const { own } = useCaseEdit();
  const markers = useMemo(() => evidenceMarkers(c), [c]);
  const selected = useScene((s) => sceneIdOf(s.selectedId));
  const openSrc = useInspector((s) => (s.item?.kind === "source" ? s.item.id : null));
  const [type, setType] = useState<string>("");
  const [query, setQuery] = useState("");
  const types = [...new Set(c.sources.map((s) => s.type))];
  const q = query.trim().toLowerCase();
  const sources = c.sources.filter((s) => (!type || s.type === type) && (!q || `${s.label} ${s.caveat ?? ""}`.toLowerCase().includes(q)));
  const facts: [string, number][] = [
    ["Материалы", c.sources.length],
    ["Пятна крови", c.stains.length],
    ["Пробы", c.samples.length],
    ["Показания", c.statements.length],
    ["Наблюдения", c.observations.length],
  ];
  return (
    <div className="inv">
      <header className="inv-head">
        <p className="inv-summary">{c.summary}</p>
        <dl className="inv-facts">
          {facts.map(([k, n]) => (
            <div key={k}>
              <dt className="label">{k}</dt>
              <dd className="num" data-testid={k === "Материалы" ? "sources-count" : undefined}>
                {n}
              </dd>
            </div>
          ))}
        </dl>
      </header>

      <section aria-labelledby="inv-evidence">
        <div className="inv-bar">
          <h2 id="inv-evidence" className="inv-title">
            Улики на месте происшествия <span className="counter num">{markers.length}</span>
          </h2>
          {own && markers.length > 0 && (
            <button type="button" className="btn btn--line" onClick={startNewMark} data-testid="inv-add-mark">
              Поставить метку
            </button>
          )}
        </div>
        <table className="inv-table">
          <thead>
            <tr>
              <th scope="col">Метка</th>
              <th scope="col">Что</th>
              <th scope="col">Материалы</th>
              <th scope="col">
                <span className="visually-hidden">Действия</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {markers.length === 0 && (
              <tr>
                <td colSpan={4} className="inv-empty">
                  {own ? (
                    <>
                      Меток пока нет. Отметьте на плане, где лежат улики: каждая метка получит номер и ссылки на материалы.{" "}
                      <button type="button" className="btn btn--line" onClick={startNewMark} data-testid="inv-new-mark">
                        Поставить метку на плане
                      </button>
                    </>
                  ) : (
                    <span className="muted">Меток улик в деле нет.</span>
                  )}
                </td>
              </tr>
            )}
            {markers.map((m) => {
              const xp = expertTargets(c, m.id);
              const src = sourcesFor(c, m.id);
              return (
                <tr key={m.id} data-picked={selected === m.id || undefined} data-row={m.id}>
                  <td>
                    <span className="tag">{m.number}</span>
                  </td>
                  <td>
                    <button type="button" className="inv-name" onClick={() => inspect(m.id)}>
                      {m.label}
                    </button>
                    <span className="muted inv-kind">{MARKER_KIND[m.kind]}</span>
                  </td>
                  <td className="inv-srcs">
                    <div>
                      {src.length ? (
                        src.map((s) => (
                          <button key={s.id} type="button" className="ins-link" onClick={(e) => openSource(s.id, e)} data-chip={s.id}>
                            {s.label}
                          </button>
                        ))
                      ) : (
                        <span className="muted">нет</span>
                      )}
                    </div>
                  </td>
                  <td className="inv-actions">
                    <button type="button" className="btn btn--line" onClick={() => navigate({ section: "place", view: "plan", sel: m.id }, "push")}>
                      На плане
                    </button>
                    {xp.length > 0 && (
                      <button type="button" className="btn btn--line" onClick={() => openExpertFor(xp[0])} data-testid="row-expert">
                        Экспертиза
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>

      <section aria-labelledby="inv-sources">
        <div className="inv-bar">
          <h2 id="inv-sources" className="inv-title">
            Опись материалов <span className="counter num">{sources.length === c.sources.length ? c.sources.length : `${sources.length} из ${c.sources.length}`}</span>
          </h2>
          <label className="field field--inline">
            <span>Вид</span>
            <select value={type} onChange={(e) => setType(e.target.value)} data-testid="source-type">
              <option value="">все</option>
              {types.map((t) => (
                <option key={t} value={t}>
                  {SOURCE_TYPE[t] ?? t}
                </option>
              ))}
            </select>
          </label>
          <label className="field field--inline">
            <span>Найти</span>
            <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="название или оговорка" data-testid="source-query" />
          </label>
        </div>
        {own && <UploadZone caseId={c.id} />}
        <table className="inv-table sources">
          <thead>
            <tr>
              <th scope="col">Материал</th>
              <th scope="col">Вид</th>
              <th scope="col" className="num">
                Надёжность
              </th>
            </tr>
          </thead>
          <tbody>
            {sources.map((s) => (
              <tr key={s.id} data-picked={openSrc === s.id || undefined}>
                <td>
                  <button type="button" className="inv-name" onClick={(e) => openSource(s.id, e)} data-chip={s.id}>
                    {s.label}
                  </button>
                  {s.caveat && <span className="sources-caveat">{s.caveat}</span>}
                </td>
                <td>{SOURCE_TYPE[s.type] ?? s.type}</td>
                <td className="num">{ru(s.reliabilityWeight, 1)}</td>
              </tr>
            ))}
            {sources.length === 0 && (
              <tr>
                <td colSpan={3} className="muted">
                  {c.sources.length === 0 ? "Материалов пока нет." : "Ничего не нашлось: измените вид или запрос."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </section>
      <p className="disclaimer">{c.disclaimer}</p>
    </div>
  );
}
