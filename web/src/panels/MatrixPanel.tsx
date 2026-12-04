// Матрица версий (ACH): строки — проверяемые предсказания, столбцы — версии. Отметка C / I / ? с рисунком и словом.
// Внизу — счёт и «наименее опровергнутая». Клик по ячейке — результат проверки и материалы (ещё клик — оригинал).
import { useEffect, useMemo, useState } from "react";
import { api } from "../api/client";
import { useScene } from "../state/scene";
import type { AchCell, AchMatrix, Case, CaseState, EventPlan, Hypothesis, PhysicsReport, Prediction, RankedCheck } from "../types/generated";
import { describeClaim, MARK, num, PHYS_BASIS, PHYS_VERDICT, RESULT } from "../ui/labels";
import { SourceChips } from "../ui/SourceChip";
import { Status } from "../ui/Status";

interface Line {
  key: string;
  text: string;
  /** версия → её предсказание и отметка */
  by: Record<string, { p: Prediction; cell: AchCell }>;
}

export function MatrixPanel({ c, state, onState }: { c: Case; state: CaseState; onState: (fn: (s: CaseState) => CaseState) => void }) {
  const [ach, setAch] = useState<AchMatrix | null>(null);
  const [phys, setPhys] = useState<PhysicsReport | null>(null);
  const [pick, setPick] = useState<{ line: string; h: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const selectHypothesis = useScene((s) => s.selectHypothesis);
  const shownVersion = useScene((s) => s.selectedHypothesisId);

  useEffect(() => {
    if (!state.hypotheses.length) return setAch(null);
    api.ach(c.id).then(setAch, (e: unknown) => setError(e instanceof Error ? e.message : String(e)));
    // физика — отдельный расчёт сервера: без неё матрица работает как раньше
    api.physics(c.id).then(setPhys, () => setPhys(null));
  }, [c.id, state.hypotheses]);

  const hyp = useMemo(() => new Map(state.hypotheses.map((h) => [h.id, h])), [state.hypotheses]);
  const order = ach?.ranking ?? state.hypotheses.map((h) => h.id);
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
    try {
      const r = await api.proposeHypotheses(c.id);
      if (r.llmStatus !== "ok" || !r.hypotheses.length) {
        setNote("ИИ недоступен — ручной режим. Версии вносит эксперт; для показа можно загрузить учебный пример.");
      } else {
        const known = new Set(state.hypotheses.map((h) => h.id));
        await adopt([...state.hypotheses, ...r.hypotheses.filter((h) => !known.has(h.id))], [...state.checks, ...r.checks]);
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
      {error && (
        <span className="panel-error" role="alert">
          {error}
        </span>
      )}
    </div>
  );

  if (!state.hypotheses.length)
    return (
      <div className="ach">
        {bar}
        <p className="panel-empty">Версий пока нет. Детектив обязан предложить не меньше трёх, включая несчастный случай; без модели их вносит эксперт.</p>
      </div>
    );

  const picked = pick && lines.find((l) => l.key === pick.line)?.by[pick.h];
  const plan = (id: string) => phys?.plans.find((p) => p.hypothesisId === id);
  const pickedPlan = pick?.line === PHYS ? plan(pick.h) : undefined;
  return (
    <div className="ach" data-testid="ach">
      {bar}
      <div className="ach-wrap">
        <table className="ach-table">
          <caption className="visually-hidden">Матрица версий: предсказания по строкам, версии по столбцам</caption>
          <thead>
            <tr>
              <th scope="col">Предсказание</th>
              {order.map((id) => (
                <th key={id} scope="col" className="ach-h" data-best={id === best}>
                  <button
                    type="button"
                    className="link"
                    aria-pressed={shownVersion === id}
                    onClick={() => selectHypothesis(shownVersion === id ? null : id)}
                    title="Показать призрак версии на сцене и шкале"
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
              <tr key={l.key}>
                <th scope="row">{l.text}</th>
                {order.map((id) => {
                  const hit = l.by[id];
                  if (!hit) return <td key={id} className="ach-none">— не предсказывает</td>;
                  const m = MARK[hit.cell.mark];
                  const on = pick?.line === l.key && pick.h === id;
                  return (
                    <td key={id}>
                      <button
                        type="button"
                        className={`ach-cell ach-cell--${hit.cell.mark === "?" ? "q" : hit.cell.mark}`}
                        aria-pressed={on}
                        onClick={() => setPick(on ? null : { line: l.key, h: id })}
                        aria-label={`${id}: ${hit.cell.mark}, ${m.text}. Подробнее`}
                        data-cell={hit.p.id}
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
                  const on = pick?.line === PHYS && pick.h === id;
                  return (
                    <td key={id}>
                      <button
                        type="button"
                        className={`ach-cell ach-cell--phys ach-cell--${p.verdict}`}
                        aria-pressed={on}
                        onClick={() => setPick(on ? null : { line: PHYS, h: id })}
                        aria-label={`${id}: физика — ${v.text}. Подробнее`}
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
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">Несовместимо · счёт</th>
              {order.map((id, i) => {
                const row = ach?.rows.find((r) => r.hypothesisId === id);
                return (
                  <td key={id} className="ach-score" data-testid={`score-${id}`}>
                    <span className="num">
                      {row?.inconsistent ?? "—"} · {row ? num(row.score, 1) : "—"}
                    </span>
                    <span className="muted"> место {i + 1}</span>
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
      {pickedPlan && <PhysicsDetail c={c} p={pickedPlan} title={hyp.get(pickedPlan.hypothesisId)?.title} />}
      {picked && pick && (
        <aside className="ach-detail" aria-live="polite" data-testid="cell-detail">
          <h3>
            {pick.h} · {picked.p.id}
          </h3>
          <p>{describeClaim(c, picked.p.claim)}</p>
          <p className="muted">
            Версия ждёт, что это {picked.p.expect ? "верно" : "неверно"}; вес улики {num(picked.cell.weight, 1)}.
            {picked.p.rationale ? ` ${picked.p.rationale}` : ""}
          </p>
          <p>
            Проверка: <Status {...RESULT[picked.cell.result.status]} /> {picked.cell.result.reason}
          </p>
          <p>
            Материалы: <SourceChips c={c} ids={picked.cell.result.sourceIds} empty="материалов нет — поэтому «?»" />
          </p>
        </aside>
      )}
    </div>
  );
}

/** Строка физики в матрице: ключ, не совпадающий ни с одним утверждением. */
const PHYS = "physics";

/** Физика события версии: механизм, итог и каждая проверка — с основанием и материалами. */
function PhysicsDetail({ c, p, title }: { c: Case; p: EventPlan; title?: string }) {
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

function buildLines(c: Case, hypotheses: Hypothesis[], ach: AchMatrix): Line[] {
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
