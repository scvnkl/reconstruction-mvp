// Связь на схеме связей — в контекстной панели: что она значит, на чём основана (заметка, кто и когда
// подтвердил, материалы обоих концов) и решения эксперта. Только данные дела и решения человека.
import { useMemo, useState } from "react";
import { api } from "../api/client";
import { AUTHOR } from "../state/board";
import { useInspector } from "../state/inspector";
import { sourcesFor } from "../scene/sources";
import type { Case, CaseState, Thread } from "../types/generated";
import { SOURCE_TYPE } from "../ui/labels";
import { boardThreads, buildCards, cardName, KIND_LABEL, type BoardThread } from "./model";

const ORIGIN: Record<Thread["origin"], string> = { human: "протянул эксперт", algorithm: "предложил алгоритм", ai: "предложил ИИ" };
const STATUS: Record<Thread["status"], string> = { proposed: "ждёт решения эксперта", confirmed: "подтверждена", rejected: "отклонена" };

/** Смысл связи одной фразой: «Кружка пострадавшего» и «Объяснение Белова» связаны. */
export function meaning(kind: Thread["kind"], a: string, b: string): string {
  switch (kind) {
    case "same_entity":
      return `«${a}» и «${b}» — один и тот же человек или предмет`;
    case "same_place":
      return `«${a}» и «${b}» — одно и то же место`;
    case "time_link":
      return `«${a}» и «${b}» связаны по времени`;
    case "derived_from":
      return `«${a}» получено из «${b}»`;
    case "supports":
      return `«${a}» подтверждает «${b}»`;
    case "contradicts":
      return `«${a}» противоречит «${b}»`;
    default:
      return `«${a}» и «${b}» связаны`;
  }
}

export function ThreadDetail({ c, state, onState, id }: { c: Case; state: CaseState; onState: (fn: (s: CaseState) => CaseState) => void; id: string }) {
  const cards = useMemo(() => buildCards(c, state), [c, state]);
  const t = useMemo(() => boardThreads(c, state, cards, { hideProposed: false, hideRejected: false }).find((x) => x.id === id), [c, state, cards, id]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!t) return <p className="muted">Связь больше не существует: её удалили или отклонили.</p>;
  const name = (x: string) => {
    const card = cards.find((k) => k.id === x);
    return card ? cardName(card) : x;
  };
  const sources = [...new Map([...sourcesFor(c, t.a), ...sourcesFor(c, t.b)].map((s) => [s.id, s])).values()];
  const item = { kind: "thread" as const, id };

  const run = (fn: () => Promise<void>) => async () => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const replace = (x: Thread) => onState((s) => ({ ...s, threads: [...s.threads.filter((y) => y.id !== x.id), x] }));
  const decide = (b: BoardThread, status: "confirmed" | "rejected") => run(async () => replace(await api.updateThread(c.id, b.id, { status, note: null, author: AUTHOR })));
  const remove = (b: BoardThread) =>
    run(async () => {
      await api.deleteThread(c.id, b.id);
      onState((s) => ({ ...s, threads: s.threads.filter((x) => x.id !== b.id) }));
      useInspector.getState().close();
    });

  return (
    <div className="ins-thread" data-testid="thread-panel">
      <h3 id="inspector-title">{meaning(t.kind, name(t.a), name(t.b))}</h3>
      <dl className="ins-facts">
        <div>
          <dt>Вид связи</dt>
          <dd>{KIND_LABEL[t.kind]}</dd>
        </div>
        <div>
          <dt>Статус</dt>
          <dd>
            {STATUS[t.status]}
            {t.confirmedBy ? `, ${t.confirmedBy}` : ""}
            {t.confirmedAt ? ` ${new Date(t.confirmedAt).toLocaleString("ru-RU", { dateStyle: "short", timeStyle: "short" })}` : ""}
          </dd>
        </div>
        <div>
          <dt>Кто</dt>
          <dd>{t.local ? "схема связей: расчёт и его исходные данные" : ORIGIN[t.origin]}</dd>
        </div>
      </dl>
      <section className="ins-block">
        <h4>Основание</h4>
        {t.note ? <p className="ins-quote">{t.note}</p> : <p className="muted">Заметки к связи нет.</p>}
        {sources.length > 0 ? (
          <ul className="ins-list">
            {sources.map((s) => (
              <li key={s.id}>
                <button type="button" className="ins-link" onClick={() => useInspector.getState().open({ kind: "source", id: s.id }, { from: item })} data-chip={s.id}>
                  {s.label}
                </button>
                <span className="muted"> — {SOURCE_TYPE[s.type] ?? s.type}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">У концов связи нет материалов дела.</p>
        )}
        {t.status === "proposed" && (
          <p className="muted">
            {t.kind === "same_entity" ? "Отождествить человека может только эксперт. " : ""}
            Пока связь не подтверждена, агенты её не видят.
          </p>
        )}
      </section>
      <div className="ins-actions">
        {t.status === "proposed" && (
          <>
            <button type="button" className="btn btn--accent" disabled={busy} onClick={decide(t, "confirmed")} data-testid="confirm-thread">
              Подтвердить
            </button>
            <button type="button" className="btn btn--line" disabled={busy} onClick={decide(t, "rejected")} data-testid="reject-thread">
              Отклонить
            </button>
          </>
        )}
        {t.status === "confirmed" && t.origin !== "human" && !t.local && (
          <button type="button" className="btn btn--line" disabled={busy} onClick={decide(t, "rejected")} data-testid="reject-thread">
            Отклонить
          </button>
        )}
        {t.own && (
          <button type="button" className="btn btn--line" disabled={busy} onClick={remove(t)} data-testid="delete-thread">
            Удалить мою связь
          </button>
        )}
      </div>
      {t.origin === "human" && !t.own && !t.local && <p className="muted">Связь из материалов дела: её не удаляют.</p>}
      {error && (
        <p className="panel-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
