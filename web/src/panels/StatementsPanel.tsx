// Панель показаний: дословный текст с подсвеченными цитатами, черновик утверждений с правкой полей,
// «нужно уточнить» для оговорок и открытых интервалов, «Проверить» со статусами и материалами, ручная форма без ИИ.
// Время вводится как «ЧЧ:ММ» — в секунды его переводит сервер.
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api/client";
import { clockAt } from "../scene/units.ts";
import { useScene } from "../state/scene";
import type { Case, CaseState, Clarification, ClaimDraft, Result } from "../types/generated";
import { describeClaim, RESULT, type Claim } from "../ui/labels";
import { SourceChips } from "../ui/SourceChip";
import { Status } from "../ui/Status";

type Kind = "at" | "throughout" | "sometime" | "no_entry";

interface Row {
  key: string;
  quote: string;
  kind: Kind;
  objectId: string;
  placeId: string;
  checkpointId: string;
  t: string;
  from: string;
  to: string;
  note: string | null;
  result?: Result;
  claim?: Claim;
  clarify?: string[];
  error?: string;
}

interface Unresolved {
  quote: string;
  reason: string;
}

const KIND_LABEL: Record<Kind, string> = {
  at: "был в момент",
  throughout: "был всё время",
  sometime: "был хотя бы раз",
  no_entry: "никто не вошёл",
};

let seq = 0;
const newKey = () => `row${++seq}`;

export function StatementsPanel({ c, state, onState }: { c: Case; state: CaseState; onState: (fn: (s: CaseState) => CaseState) => void }) {
  const selectedId = useScene((s) => s.selectedId);
  const [statementId, setStatementId] = useState(c.statements[0]?.id ?? "");
  const st = c.statements.find((s) => s.id === statementId);
  const people = c.objects.filter((o) => o.kind === "person");
  const blank = (quote = ""): Row => ({
    key: newKey(),
    quote,
    kind: "at",
    objectId: st?.speakerId ?? people[0]?.id ?? "",
    placeId: c.places[0]?.id ?? "",
    checkpointId: c.checkpoints[0]?.id ?? "",
    t: "",
    from: "",
    to: "",
    note: null,
  });

  const [rows, setRows] = useState<Row[]>([]);
  const [unresolved, setUnresolved] = useState<Unresolved[]>([]);
  const [aiNote, setAiNote] = useState<string | null>(null);
  const [busy, setBusy] = useState<"parse" | "check" | "save" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const textRef = useRef<HTMLDivElement>(null);

  // Показание выбрано на доске (карточка показания или человек, который его дал).
  useEffect(() => {
    const hit = c.statements.find((s) => s.id === selectedId || s.speakerId === selectedId);
    if (hit) setStatementId(hit.id);
  }, [selectedId, c.statements]);

  // Другое показание — черновик из уже принятых утверждений.
  useEffect(() => {
    setRows(state.clarifications.filter((x) => x.statementId === statementId).map((x) => fromClarification(c, x)));
    setUnresolved([]);
    setAiNote(null);
    setError(null);
    setSaved(false);
  }, [statementId]); // eslint-disable-line react-hooks/exhaustive-deps

  const patch = (key: string, p: Partial<Row>) => {
    setSaved(false);
    setRows((all) => all.map((r) => (r.key === key ? { ...r, ...p, result: undefined, claim: undefined, clarify: undefined, error: undefined } : r)));
  };

  async function parse() {
    if (!st) return;
    setBusy("parse");
    setError(null);
    try {
      const r = await api.parseStatement(c.id, st.id);
      setAiNote(r.note ?? (r.llmStatus === "ok" ? null : "Ручной режим: добавьте утверждения вручную."));
      setUnresolved(r.draft.unresolved);
      if (r.draft.claims.length) setRows((all) => [...all, ...r.draft.claims.map((d) => fromDraft(blank(d.quote), d.claim))]);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  async function check() {
    setBusy("check");
    setError(null);
    try {
      const res = await api.checkClaims(c.id, rows.map(toDraft));
      setRows((all) =>
        all.map((r, i) => {
          const item = res.items[i];
          return { ...r, result: item?.result ?? undefined, claim: item?.claim ?? undefined, clarify: item?.clarify, error: item?.error ?? undefined };
        }),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  async function save() {
    const ready = rows.filter((r) => r.claim && !r.error);
    const mine: Clarification[] = ready.map((r, i) => ({
      id: `cl_${statementId}_${i + 1}`,
      statementId,
      quote: r.quote,
      claim: r.claim!,
      note: r.note,
    }));
    const others = state.clarifications.filter((x) => x.statementId !== statementId);
    setBusy("save");
    setError(null);
    try {
      const all = await api.saveClarifications(c.id, [...others, ...mine]);
      onState((s) => ({ ...s, clarifications: all }));
      setSaved(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  async function loadExample() {
    setBusy("save");
    setError(null);
    try {
      const example = await api.exampleClarifications(c.id);
      const all = await api.saveClarifications(c.id, example);
      onState((s) => ({ ...s, clarifications: all }));
      setRows(all.filter((x) => x.statementId === statementId).map((x) => fromClarification(c, x)));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  /** Выделенный в тексте показания фрагмент становится цитатой нового утверждения. */
  function addManual() {
    const sel = getSelection();
    const inside = sel && textRef.current && sel.rangeCount > 0 && textRef.current.contains(sel.anchorNode);
    const quote = inside ? sel!.toString().trim() : "";
    setRows((all) => [...all, blank(quote)]);
    setSaved(false);
  }

  const marks = useMemo(
    () => [
      ...rows.filter((r) => r.quote).map((r) => ({ quote: r.quote, tone: r.result ? RESULT[r.result.status].tone : ("draft" as const) })),
      ...unresolved.map((u) => ({ quote: u.quote, tone: "clarify" as const })),
    ],
    [rows, unresolved],
  );

  if (!st) return <p className="muted">В деле нет показаний.</p>;
  const canSave = rows.some((r) => r.claim && !r.error);

  return (
    <div className="stm" data-testid="statements-panel">
      <div className="panel-bar">
        <label className="field field--inline">
          <span>Показание</span>
          <select value={statementId} onChange={(e) => setStatementId(e.target.value)} data-testid="statement-select">
            {c.statements.map((s) => (
              <option key={s.id} value={s.id}>
                {c.objects.find((o) => o.id === s.speakerId)?.label.split(",")[0] ?? s.speakerId}
              </option>
            ))}
          </select>
        </label>
        <button type="button" className="btn" onClick={parse} disabled={!!busy} data-testid="parse">
          {busy === "parse" ? "Разбираю…" : "Разобрать (ИИ)"}
        </button>
        <button type="button" className="btn" onClick={addManual} data-testid="add-claim">
          + Утверждение вручную
        </button>
        <button type="button" className="btn btn--primary" onClick={check} disabled={!!busy || !rows.length} data-testid="check-claims">
          {busy === "check" ? "Проверяю…" : "Проверить"}
        </button>
        <button type="button" className="btn" onClick={save} disabled={!!busy || !canSave} data-testid="save-claims">
          {saved ? "Сохранено в деле" : "Сохранить в дело"}
        </button>
        {state.clarifications.length === 0 && (
          <button type="button" className="btn btn--quiet" onClick={loadExample} disabled={!!busy} data-testid="example-claims">
            Учебный пример
          </button>
        )}
        <span className="panel-source">
          Материал: <SourceChips c={c} ids={[st.sourceId]} />
        </span>
      </div>
      {aiNote && (
        <p className="xp-llm xp-llm--manual" data-testid="parse-note">
          {aiNote}
        </p>
      )}
      {error && (
        <p className="panel-error" role="alert">
          {error}
        </p>
      )}
      <div className="stm-cols">
        <div>
          <div className="stm-text" ref={textRef} data-testid="statement-text">
            <Highlighted text={st.text} marks={marks} />
          </div>
          <p className="muted stm-hint">Выделите фрагмент текста и нажмите «+ Утверждение вручную» — он станет цитатой.</p>
          {unresolved.length > 0 && (
            <ul className="stm-unresolved" aria-label="Нужно уточнить">
              {unresolved.map((u) => (
                <li key={u.quote}>
                  <Status tone="conflict" text="нужно уточнить" /> «{u.quote}» — {u.reason}
                  <button type="button" className="link" onClick={() => setRows((all) => [...all, blank(u.quote)])}>
                    уточнить вручную
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="stm-rows">
          {rows.length === 0 && <p className="panel-empty">Утверждений пока нет. Разберите показание моделью или добавьте вручную.</p>}
          {rows.map((r) => (
            <fieldset key={r.key} className="claim-row" data-claim-row={r.key}>
              <legend className="visually-hidden">Утверждение</legend>
              <label className="field claim-quote">
                <span>Цитата</span>
                <input value={r.quote} onChange={(e) => patch(r.key, { quote: e.target.value })} placeholder="дословно из показания" />
              </label>
              <label className="field">
                <span>Что утверждается</span>
                <select value={r.kind} onChange={(e) => patch(r.key, { kind: e.target.value as Kind })}>
                  {(Object.keys(KIND_LABEL) as Kind[]).map((k) => (
                    <option key={k} value={k}>
                      {KIND_LABEL[k]}
                    </option>
                  ))}
                </select>
              </label>
              {r.kind === "no_entry" ? (
                <label className="field">
                  <span>Пункт прохода</span>
                  <select value={r.checkpointId} onChange={(e) => patch(r.key, { checkpointId: e.target.value })}>
                    {c.checkpoints.map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.label}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <>
                  <label className="field">
                    <span>Кто</span>
                    <select value={r.objectId} onChange={(e) => patch(r.key, { objectId: e.target.value })}>
                      {c.objects.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.label.split(",")[0]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="field">
                    <span>Зона</span>
                    <select value={r.placeId} onChange={(e) => patch(r.key, { placeId: e.target.value })}>
                      {c.places.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </>
              )}
              {r.kind === "at" ? (
                <TimeField label="Время" value={r.t} open={!r.t} onChange={(t) => patch(r.key, { t })} />
              ) : (
                <>
                  <TimeField label="С" value={r.from} open={!r.from} onChange={(from) => patch(r.key, { from })} />
                  <TimeField label="До" value={r.to} open={!r.to} onChange={(to) => patch(r.key, { to })} />
                </>
              )}
              <button type="button" className="btn btn--icon claim-del" onClick={() => setRows((all) => all.filter((x) => x.key !== r.key))} aria-label="Убрать утверждение" title="Убрать">
                ×
              </button>
              <div className="claim-result" aria-live="polite">
                {r.result ? (
                  <>
                    <Status {...RESULT[r.result.status]} />
                    <span>{r.result.reason}</span>
                    <SourceChips c={c} ids={r.result.sourceIds} empty="материалов нет" />
                  </>
                ) : r.clarify?.length ? (
                  <>
                    <Status tone="conflict" text="нужно уточнить" />
                    <span>{r.error}</span>
                  </>
                ) : r.error ? (
                  <>
                    <Status tone="conflict" text="ошибка в полях" />
                    <span>{r.error}</span>
                  </>
                ) : (
                  <span className="muted">{needsClarify(r) ? "нужно уточнить время: интервал открыт" : "не проверено"}</span>
                )}
              </div>
            </fieldset>
          ))}
        </div>
      </div>
    </div>
  );
}

function TimeField({ label, value, open, onChange }: { label: string; value: string; open: boolean; onChange: (v: string) => void }) {
  return (
    <label className="field field--time" data-open={open}>
      <span>{label}</span>
      <input value={value} onChange={(e) => onChange(e.target.value)} placeholder="ЧЧ:ММ" inputMode="numeric" pattern="\d{1,2}:\d{2}" />
    </label>
  );
}

const needsClarify = (r: Row) => (r.kind === "at" ? !r.t : !r.from || !r.to);
const nul = (s: string) => (s.trim() ? s.trim() : null);

function toDraft(r: Row): ClaimDraft {
  if (r.kind === "at") return { kind: "at", objectId: r.objectId, placeId: r.placeId, t: nul(r.t) };
  if (r.kind === "no_entry") return { kind: "no_entry", checkpointId: r.checkpointId, from: nul(r.from), to: nul(r.to) };
  return { kind: r.kind, objectId: r.objectId, placeId: r.placeId, from: nul(r.from), to: nul(r.to) };
}

function fromDraft(base: Row, d: ClaimDraft): Row {
  switch (d.kind) {
    case "at":
      return { ...base, kind: "at", objectId: d.objectId, placeId: d.placeId, t: d.t ?? "" };
    case "throughout":
    case "sometime":
      return { ...base, kind: d.kind, objectId: d.objectId, placeId: d.placeId, from: d.from ?? "", to: d.to ?? "" };
    case "no_entry":
      return { ...base, kind: "no_entry", checkpointId: d.checkpointId, from: d.from ?? "", to: d.to ?? "" };
    default:
      return { ...base, note: `вид «${d.kind}» правится в матрице версий` };
  }
}

function fromClarification(c: Case, x: Clarification): Row {
  const clock = (t: number) => clockAt(c.startClock, t);
  const base: Row = { key: newKey(), quote: x.quote, kind: "at", objectId: "", placeId: "", checkpointId: "", t: "", from: "", to: "", note: x.note, claim: x.claim };
  const cl = x.claim;
  if (cl.kind === "at") return { ...base, objectId: cl.objectId, placeId: cl.placeId, t: clock(cl.t) };
  if (cl.kind === "throughout" || cl.kind === "sometime")
    return { ...base, kind: cl.kind, objectId: cl.objectId, placeId: cl.placeId, from: clock(cl.from), to: clock(cl.to) };
  if (cl.kind === "no_entry") return { ...base, kind: "no_entry", checkpointId: cl.checkpointId, from: clock(cl.from), to: clock(cl.to) };
  return { ...base, note: describeClaim(c, cl) };
}

type MarkTone = "ok" | "bad" | "unknown" | "conflict" | "info" | "draft" | "clarify";

/** Текст показания с подсветкой цитат. Пересечения отдаются первой цитате, текст не меняется. */
function Highlighted({ text, marks }: { text: string; marks: { quote: string; tone: MarkTone }[] }) {
  const ranges: { from: number; to: number; tone: MarkTone }[] = [];
  for (const m of marks) {
    const at = text.indexOf(m.quote);
    if (at < 0) continue;
    const r = { from: at, to: at + m.quote.length, tone: m.tone };
    if (!ranges.some((x) => x.from < r.to && r.from < x.to)) ranges.push(r);
  }
  ranges.sort((a, b) => a.from - b.from);
  const out: React.ReactNode[] = [];
  let pos = 0;
  ranges.forEach((r, i) => {
    if (r.from > pos) out.push(text.slice(pos, r.from));
    out.push(
      <mark key={i} className={`q q--${r.tone}`} data-tone={r.tone}>
        {text.slice(r.from, r.to)}
      </mark>,
    );
    pos = r.to;
  });
  out.push(text.slice(pos));
  return <p>{out}</p>;
}
