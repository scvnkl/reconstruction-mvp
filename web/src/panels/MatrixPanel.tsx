// Матрица версий (ACH): строки — проверяемые утверждения, столбцы — версии. Отметка C / I / ? с рисунком и словом.
// Внизу — счёт и «наименее опровергнутая». Клик по ячейке — основание оценки в контекстной панели:
// что предполагает версия, что зафиксировано, на какой материал опирается. Выбранная ячейка — в адресе.
import { useEffect, useMemo, useState } from "react";
import { api } from "../api/client";
import { syncUrl } from "../app/navigate";
import { useAnalysis } from "../state/analysis";
import { useInspector } from "../state/inspector";
import { useScene } from "../state/scene";
import { useWorkspace } from "../state/workspace";
import type {
  AchCell, AchMatrix, Case, CaseState, EventPlan, Hypothesis, Prediction, RankedCheck, ReviewSide, VersionReview,
} from "../types/generated";
import { describeClaim, MARK, MECHANISM, num, PHYS_BASIS, PHYS_VERDICT, RESULT, REVIEW_VERDICT } from "../ui/labels";
import { SourceChips } from "../ui/SourceChip";
import { Status } from "../ui/Status";
import { blankMatrix } from "../ui/blankMatrix.ts";
import { byVersionId } from "../ui/order.ts";
import { detectiveAnswer, detectiveText, reviewText } from "../api/readable.ts";
import { type Tape, Teletype, useLive } from "../ui/Teletype";

export interface Line {
  key: string;
  text: string;
  /** версия → её предсказание и отметка */
  by: Record<string, { p: Prediction; cell: AchCell }>;
}

export function MatrixPanel({ c, state, onState }: { c: Case; state: CaseState; onState: (fn: (s: CaseState) => CaseState) => void }) {
  const ach = useAnalysis((s) => s.ach);
  const phys = useAnalysis((s) => s.phys);
  const reviews = useAnalysis((s) => s.reviews);
  const loadError = useAnalysis((s) => s.error);
  // лента детектива: показываем, пока он пишет, и оставляем после итога, пока эксперт её не закроет.
  // Другое дело — прошлый запуск отменяется, его поздние кусочки в ленту не попадают.
  const live = useLive();
  const [tapeShown, setTapeShown] = useState(false);
  const { cancel } = live;
  useEffect(() => {
    setTapeShown(false);
    return cancel;
  }, [c.id, cancel]);
  const cell = useWorkspace((s) => s.cell);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const selectHypothesis = useScene((s) => s.selectHypothesis);
  const shownVersion = useScene((s) => s.selectedHypothesisId);

  useEffect(() => {
    useAnalysis.getState().load(c.id, state.hypotheses.length > 0);
  }, [c.id, state.hypotheses]);

  /** Клик по ячейке: основание — в панели; повторный клик по той же ячейке закрывает. */
  function pickCell(id: string) {
    const ws = useWorkspace.getState();
    const ins = useInspector.getState();
    if (ws.cell === id && ins.item?.kind === "basis" && ins.item.cell === id) {
      ws.setCell(null);
      ins.close();
    } else {
      ws.setCell(id);
      ins.open({ kind: "basis", cell: id });
    }
    syncUrl();
  }
  const pickedH = cell ? cell.slice(0, cell.indexOf(":")) : null;
  const pickedLine = cell ? cell.slice(cell.indexOf(":") + 1) : null;

  const hyp = useMemo(() => new Map(state.hypotheses.map((h) => [h.id, h])), [state.hypotheses]);
  // столбцы — по номеру версии (H1, H2, …), чтобы версия не прыгала между столбцами; место по счёту — внизу столбца
  const order = useMemo(() => byVersionId(state.hypotheses.map((h) => h.id)), [state.hypotheses]);
  const place = useMemo(() => new Map((ach?.ranking ?? []).map((id, i) => [id, i + 1])), [ach]);
  const lines = useMemo(() => (ach ? buildLines(c, state.hypotheses, ach) : []), [c, state.hypotheses, ach]);
  const best = ach && !ach.tie ? ach.ranking[0] : null;

  async function adopt(list: Hypothesis[], checks = state.checks) {
    const saved = await api.saveHypotheses(c.id, list, checks);
    onState((s) => ({ ...s, hypotheses: saved.hypotheses, checks: saved.checks }));
  }

  async function propose() {
    setBusy(true);
    setNote(null);
    setError(null);
    setTapeShown(true);
    try {
      const ran = await live.run((onEvent, signal) => api.proposeHypothesesLive(c.id, onEvent, signal));
      if (!ran.ok) return; // отменён или не ответил: лента говорит, что случилось, и предлагает повтор
      const r = ran.value;
      if (r.llmStatus === "fallback") {
        // модель ответила, но страж дважды не принял ответ
        live.finish({ tone: "bad", text: "страж не принял ответ и после исправления" });
        setNote("Модель ответила, но страж не принял ответ и после исправления — ручной режим.");
      } else if (r.llmStatus !== "ok" || !r.hypotheses.length) {
        live.finish({ tone: "manual", text: r.llmStatus === "off" ? "ИИ выключен — ручной режим" : "модель недоступна — ручной режим" });
        setNote("ИИ недоступен — ручной режим. Версии вносит эксперт; для показа можно загрузить учебный пример.");
      } else {
        const known = new Set(state.hypotheses.map((h) => h.id));
        await adopt([...state.hypotheses, ...r.hypotheses.filter((h) => !known.has(h.id))], [...state.checks, ...r.checks]);
        live.finish({ tone: "ok", text: `страж принял ответ, версий: ${r.hypotheses.length}` }, detectiveAnswer(r.hypotheses, r.checks));
        setNote(`Детектив предложил версий: ${r.hypotheses.length}. Это черновик эксперта: проверьте и удалите лишнее.`);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function example() {
    setBusy(true);
    setError(null);
    try {
      const ex = await api.exampleHypotheses(c.id);
      await adopt(ex.hypotheses, ex.checks);
      // учебный пример — не ответ модели: лента печатает его с этой пометкой
      live.example(detectiveAnswer(ex.hypotheses, ex.checks), `внесён в матрицу, версий: ${ex.hypotheses.length}`);
      setTapeShown(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const bar = (
    <div className="panel-bar">
      <button type="button" className="btn" onClick={propose} disabled={busy} data-testid="propose">
        {busy ? "Жду детектива…" : "Предложить версии (ИИ)"}
      </button>
      {!state.hypotheses.length && (
        <button type="button" className="btn btn--quiet" onClick={example} disabled={busy} data-testid="example-hypotheses">
          Учебный пример
        </button>
      )}
      {note && <span className="xp-llm xp-llm--manual">{note}</span>}
      {tapeShown && !busy && (
        <button type="button" className="btn btn--quiet" onClick={() => setTapeShown(false)} data-testid="teletype-close">
          Скрыть ленту
        </button>
      )}
      {(error || loadError) && (
        <span className="panel-error" role="alert">
          {error || loadError}
        </span>
      )}
    </div>
  );
  const tapeView = tapeShown && (
    <Teletype
      tape={live.tape}
      who="Детектив"
      read={detectiveText}
      onRetry={propose}
      foot={(lines, t) => {
        const n = lines.filter((l) => l.tone === "head").length;
        if (t.status === "running") return n ? <b>{`Видно версий: ${n}. В матрицу они встанут, когда страж примет ответ.`}</b> : <span>версии появятся здесь, как только модель допишет название</span>;
        return t.status === "done" && t.source === "model" && t.outcome?.tone === "ok" ? <span>Версии в матрице ниже — это черновик эксперта: проверьте и удалите лишнее.</span> : null;
      }}
    />
  );

  if (!state.hypotheses.length)
    return (
      <div className="ach">
        {bar}
        {tapeView}
        {!busy && (
          <figure className="ach-blank" data-testid="ach-blank">
            <pre aria-hidden="true">{blankMatrix(c)}</pre>
            <figcaption className="panel-empty">
              Версий пока нет. Строки бланка — то, чем дело проверит каждую версию. Детектив обязан занять не меньше трёх
              столбцов, один из них — несчастный случай (НС); без модели версии вносит эксперт.
            </figcaption>
          </figure>
        )}
      </div>
    );

  const plan = (id: string) => phys?.plans.find((p) => p.hypothesisId === id);
  const review = (id: string) => reviews?.find((r) => r.hypothesisId === id);
  return (
    <div className="ach" data-testid="ach">
      {bar}
      {tapeView}
      <div className="ach-wrap">
        <table className="ach-table">
          <caption className="visually-hidden">Матрица версий: предсказания по строкам, версии по столбцам</caption>
          <thead>
            <tr>
              <th scope="col">Предсказание</th>
              {order.map((id) => (
                <th key={id} scope="col" className="ach-h" data-best={id === best} data-picked={pickedH === id || undefined}>
                  <button
                    type="button"
                    className="link"
                    aria-pressed={shownVersion === id}
                    onClick={() => selectHypothesis(shownVersion === id ? null : id)}
                    title="Показать событие версии на месте происшествия"
                  >
                    {id}
                  </button>
                  <span>{hyp.get(id)?.title}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => (
              <tr key={l.key} data-picked={(pickedH && l.by[pickedH]?.p.id === pickedLine) || undefined}>
                <th scope="row">{l.text}</th>
                {order.map((id) => {
                  const hit = l.by[id];
                  if (!hit) return <td key={id} className="ach-none">— не предсказывает</td>;
                  const m = MARK[hit.cell.mark];
                  const cellId = `${id}:${hit.p.id}`;
                  const on = cell === cellId;
                  return (
                    <td key={id}>
                      <button
                        type="button"
                        className={`ach-cell ach-cell--${hit.cell.mark === "?" ? "q" : hit.cell.mark}`}
                        aria-pressed={on}
                        onClick={() => pickCell(cellId)}
                        aria-label={`${id}: ${m.text} — «${l.text}». Показать основание`}
                        data-cell={hit.p.id}
                        data-cell-id={cellId}
                      >
                        <b>{hit.cell.mark}</b>
                        <Status tone={m.tone} text={m.text} />
                        <small>ждёт: {hit.p.expect ? "верно" : "неверно"}</small>
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
            {phys && (
              <tr className="ach-phys">
                <th scope="row">
                  Физика события <span className="muted">— алгоритм: можно ли так физически</span>
                </th>
                {order.map((id) => {
                  const p = plan(id);
                  if (!p) return <td key={id} className="ach-none">—</td>;
                  const v = PHYS_VERDICT[p.verdict];
                  const on = cell === `${id}:${PHYS}`;
                  return (
                    <td key={id}>
                      <button
                        type="button"
                        className={`ach-cell ach-cell--phys ach-cell--${p.verdict}`}
                        aria-pressed={on}
                        onClick={() => pickCell(`${id}:${PHYS}`)}
                        aria-label={`${id}: физика события — ${v.text}. Показать основание`}
                        data-phys={id}
                      >
                        <Status tone={v.tone} text={v.text} />
                        <small>{p.mechanism ? p.mechanismLabel : "механизм не определён"}</small>
                      </button>
                    </td>
                  );
                })}
              </tr>
            )}
            {reviews && (
              <tr className="ach-review">
                <th scope="row">
                  Сверка с уликами <span className="muted">— итог: матрица и физика вместе; ИИ — отдельно, по кнопке</span>
                </th>
                {order.map((id) => {
                  const r = review(id);
                  if (!r) return <td key={id} className="ach-none">—</td>;
                  const v = REVIEW_VERDICT[r.server.verdict];
                  const on = cell === `${id}:${REVIEW}`;
                  return (
                    <td key={id}>
                      <button
                        type="button"
                        className={`ach-cell ach-cell--phys ach-cell--${r.server.verdict}`}
                        aria-pressed={on}
                        onClick={() => pickCell(`${id}:${REVIEW}`)}
                        aria-label={`${id}: сверка с уликами — ${v.text}. Показать основание`}
                        data-review={id}
                      >
                        <Status tone={v.tone} text={v.text} />
                        <small>
                          {r.server.wrong.length ? `расхождений: ${r.server.wrong.length}` : `подтверждений: ${r.server.supported.length}`}
                        </small>
                      </button>
                    </td>
                  );
                })}
              </tr>
            )}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">Несовместимо · счёт</th>
              {order.map((id) => {
                const row = ach?.rows.find((r) => r.hypothesisId === id);
                return (
                  <td key={id} className="ach-score" data-testid={`score-${id}`}>
                    <span className="num">
                      {row?.inconsistent ?? "—"} · {row ? num(row.score, 1) : "—"}
                    </span>
                    {place.has(id) && <span className="muted"> место {place.get(id)}</span>}
                    {id === best && <span className="ach-best">наименее опровергнутая</span>}
                  </td>
                );
              })}
            </tr>
          </tfoot>
        </table>
        {ach?.tie && <p className="muted">Первые места делят несколько версий: наименее опровергнутую выделить нельзя.</p>}
        <p className="muted ach-hint">Счёт — сумма весов опровергающих улик: чем меньше, тем меньше версию опровергают материалы. Это не вероятность.</p>
        {!!phys?.facts.length && (
          <div className="ach-facts" data-testid="physics-facts">
            <b>По уликам, без версий:</b>
            {phys.facts.map((f) => (
              <p key={f.patternId}>{f.text}</p>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** Строки физики и сверки в матрице: ключи, не совпадающие ни с одним утверждением. */
export const PHYS = "physics";
export const REVIEW = "review";

/** Физика события версии: механизм, итог и каждая проверка — с основанием и материалами. */
export function PhysicsDetail({ c, p, title }: { c: Case; p: EventPlan; title?: string }) {
  const v = PHYS_VERDICT[p.verdict];
  return (
    <aside className="ach-detail" aria-live="polite" data-testid="physics-detail">
      <h3>{p.hypothesisId} · физика события</h3>
      {title && <p className="muted">{title}</p>}
      <p>
        <Status tone={v.tone} text={v.text} />{" "}
        {p.mechanism ? (
          <>
            механизм: {p.mechanismLabel}
            {!p.explicit && <span className="muted"> (версия его не назвала — выведен по месту и позе)</span>}
          </>
        ) : (
          "механизм не определён: в версии нет места удара"
        )}
      </p>
      <ul className="phys-checks">
        {p.checks.map((k) => (
          <li key={k.id} data-check={k.id}>
            <div className="phys-head">
              <b>{k.label}</b> <Status {...RESULT[k.status]} /> <span className="phys-basis">{PHYS_BASIS[k.basis]}</span>
            </div>
            <p>{k.reason}</p>
            {!!k.sourceIds.length && <SourceChips c={c} ids={k.sourceIds} />}
          </li>
        ))}
      </ul>
      {!!p.notes.length && (
        <ul className="muted phys-notes">
          {p.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}
      <p className="muted">«По уликам» — проверено расчётом брызг и наблюдениями; «по словам версии» — версия так утверждает, физика говорит лишь, возможно ли это.</p>
    </aside>
  );
}

/**
 * Сверка версии криминалиста с уликами: слева направо — вывод алгоритма (есть всегда) и мнение ИИ (по кнопке).
 * ИИ получает версию и улики раздельно и не может смягчить вывод алгоритма — это проверяет страж на сервере.
 */
export function ReviewDetail({
  c,
  r,
  h,
  ai,
  onAsk,
  tape,
  tapeOpen,
  onSettled,
}: {
  c: Case;
  r: VersionReview;
  h?: Hypothesis;
  ai?: VersionReview | "busy" | Error;
  onAsk: () => void;
  tape: Tape;
  /** Лента сверки на виду: пока модель пишет и пока текст допечатывается. */
  tapeOpen: boolean;
  onSettled: () => void;
}) {
  return (
    <aside className="ach-detail rev" aria-live="polite" data-testid="review-detail">
      <h3>{r.hypothesisId} · сверка с уликами</h3>
      <p className="muted">{r.title}</p>
      {h?.narrative && (
        <blockquote className="rev-narrative">
          <span className="phys-basis">версия криминалиста</span>
          {h.narrative}
        </blockquote>
      )}
      <ReviewBlock c={c} who="Алгоритм" hint="матрица версий и физика события" side={r.server} testid="review-server" />
      <section className="rev-side" data-testid="review-ai">
        <h4>
          ИИ-детектив <span className="muted">— отдельное мнение, не вывод</span>
        </h4>
        {!tapeOpen && (ai === undefined || ai === "busy") && (
          <>
            <p className="muted">ИИ получит версию и улики раздельно и скажет, в чём криминалист не прав. Смягчить вывод алгоритма ему не даст страж.</p>
            <button type="button" className="btn btn--quiet" onClick={onAsk} data-testid="review-ask">
              Спросить ИИ: права ли версия
            </button>
          </>
        )}
        {tapeOpen && <Teletype tape={tape} who="Сверка версии" read={reviewText} onRetry={onAsk} onSettled={onSettled} />}
        {!tapeOpen && ai instanceof Error && (
          <p className="panel-error" role="alert">
            Сверка не ответила: {ai.message}{" "}
            <button type="button" className="btn btn--line" onClick={onAsk} data-testid="review-retry">
              Повторить
            </button>
          </p>
        )}
        {!tapeOpen && ai && ai !== "busy" && !(ai instanceof Error) && <AiAnswer c={c} r={ai} />}
      </section>
    </aside>
  );
}

function AiAnswer({ c, r }: { c: Case; r: VersionReview }) {
  if (r.llmStatus === "off" || r.llmStatus === "unavailable")
    return <p className="xp-llm xp-llm--manual">ИИ недоступен — ручной режим. Остаётся вывод алгоритма выше.</p>;
  if (!r.ai)
    return (
      <p className="xp-llm xp-llm--manual">
        Страж отклонил ответ ИИ{r.guard?.errors[0] ? `: ${r.guard.errors[0]}` : ""}. Остаётся вывод алгоритма выше.
      </p>
    );
  return (
    <>
      <ReviewBlock c={c} side={r.ai} />
      <p className="muted rev-meta">
        {r.llm ? `модель ${r.llm.model}, промпт ${r.llm.promptVersion}${r.llm.cached ? ", из кэша" : ""}` : ""}
        {r.guard && !r.guard.passed ? " · страж убрал часть пунктов" : ""}
      </p>
    </>
  );
}

function ReviewBlock({ c, side, who, hint, testid }: { c: Case; side: ReviewSide; who?: string; hint?: string; testid?: string }) {
  const v = REVIEW_VERDICT[side.verdict];
  const body = (
    <>
      <p>
        <Status tone={v.tone} text={v.text} /> {side.summary}
      </p>
      {side.mechanism && <p className="muted">механизм: {MECHANISM[side.mechanism] ?? side.mechanism}</p>}
      {!!side.wrong.length && (
        <>
          <b className="rev-title">Где версия расходится с уликами</b>
          <ul className="phys-checks">
            {side.wrong.map((w) => (
              <li key={w.text}>
                <p>{w.text}</p>
                {!!w.sourceIds.length && <SourceChips c={c} ids={w.sourceIds} />}
              </li>
            ))}
          </ul>
        </>
      )}
      {!!side.supported.length && (
        <details>
          <summary>Что подтверждают материалы ({side.supported.length})</summary>
          <ul className="phys-checks">
            {side.supported.map((w) => (
              <li key={w.text}>
                <p>{w.text}</p>
                {!!w.sourceIds.length && <SourceChips c={c} ids={w.sourceIds} />}
              </li>
            ))}
          </ul>
        </details>
      )}
      {!!side.missing.length && (
        <details>
          <summary>Чего не хватает ({side.missing.length})</summary>
          <ul className="phys-notes">
            {side.missing.map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
  if (!who) return body;
  return (
    <section className="rev-side" data-testid={testid}>
      <h4>
        {who} <span className="muted">— {hint}</span>
      </h4>
      {body}
    </section>
  );
}

export function buildLines(c: Case, hypotheses: Hypothesis[], ach: AchMatrix): Line[] {
  const lines = new Map<string, Line>();
  for (const h of hypotheses) {
    const row = ach.rows.find((r) => r.hypothesisId === h.id);
    for (const p of h.predictions) {
      const cell = row?.cells.find((x) => x.predictionId === p.id);
      if (!cell) continue;
      const key = JSON.stringify(p.claim);
      const line = lines.get(key) ?? { key, text: describeClaim(c, p.claim), by: {} };
      line.by[h.id] = { p, cell };
      lines.set(key, line);
    }
  }
  return [...lines.values()];
}

/** «Что проверить дальше»: проверки по числу пар версий, которые они различают. */
export function NextChecksPanel({ c, state }: { c: Case; state: CaseState }) {
  const [list, setList] = useState<RankedCheck[] | null>(null);
  useEffect(() => {
    api.nextChecks(c.id).then(setList, () => setList([]));
  }, [c.id, state.hypotheses, state.checks]);
  const k = state.hypotheses.length;
  const maxPairs = (k * (k - 1)) / 2 || 1;
  if (!list) return <p className="muted">Считаю…</p>;
  if (!list.length) return <p className="panel-empty">Проверок пока нет: они приходят вместе с версиями.</p>;
  return (
    <ol className="next" data-testid="next-checks">
      {list.map((r) => {
        const check = state.checks.find((x) => x.id === r.checkId);
        return (
          <li key={r.checkId} data-diag={r.diagnosticity}>
            <div className="next-head">
              <b>{r.label}</b>
              <span className="next-meter" aria-hidden="true">
                <i style={{ width: `${(100 * r.diagnosticity) / maxPairs}%` }} />
              </span>
              <span className="num">
                различает {r.diagnosticity} из {maxPairs} пар
              </span>
            </div>
            <p className="muted">
              {r.pairs.length ? `Различает версии ${r.pairs.map(([a, b]) => `${a}–${b}`).join(", ")}.` : "Не различает версии: все ждут одного и того же или не предсказывают исход."}
            </p>
            {check && (
              <p className="next-outcomes">
                {Object.entries(check.outcomes).map(([h, i]) => (
                  <span key={h}>
                    <b>{h}:</b> {i === null ? "не предсказывает" : check.options[i]}
                  </span>
                ))}
              </p>
            )}
          </li>
        );
      })}
    </ol>
  );
}
