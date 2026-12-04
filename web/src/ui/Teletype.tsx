// Лента агента — одна для детектива, сверки версии и экспертов: что модель пишет прямо сейчас, но ТЕКСТОМ.
// Модель отвечает JSON для стража; лента показывает из него только текст для человека (api/readable.ts),
// без служебных полей, рассуждений модели и кода. Текст проявляется короткими группами знаков (ui/typewriter.ts),
// активная строка кончается курсором; при «уменьшить движение» текст виден сразу.
// Пока страж не решил, это черновик: так и подписано. Принятое попадает в дело тем же порядком, что и раньше
// (матрица, выводы эксперта) — лента только показывает ход.
// Каждый запуск отдельный: повтор, другое дело или уход из раздела отменяют прошлый запрос, и его поздние
// кусочки в новую ленту не попадают.
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useReducer, useRef, useState } from "react";
import { isAbort } from "../api/client";
import type { ReadLine } from "../api/readable.ts";
import type { AgentEvent } from "../types/generated";
import { draftOf, idle, type Outcome, type Tape, tapeReduce, tapeStatus } from "./tape.ts";
import { flatten, keepShown, revealLines, stepSize, TICK_MS } from "./typewriter.ts";

export type { Outcome, Tape };
import "./teletype.css";

/** Чем кончился запуск: итог, ошибка (лента уже показывает её с повтором) или отмена (error: null). */
export type Ran<T> = { ok: true; value: T } | { ok: false; error: string | null };

/**
 * Запуски агента с лентой. run(go) отменяет прошлый запуск, начинает новую ленту и возвращает итог.
 * Ошибку лента показывает сама, с кнопкой «Повторить»; отменённый запуск ничего не меняет.
 * abortOnUnmount: уход из раздела отменяет запрос (детектив, эксперт); сверку можно дождаться и после.
 */
export function useLive({ abortOnUnmount = true }: { abortOnUnmount?: boolean } = {}) {
  const [tape, dispatch] = useReducer(tapeReduce, undefined, () => idle());
  const ctl = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      if (abortOnUnmount) ctl.current?.abort();
    },
    [abortOnUnmount],
  );
  const run = useCallback(async <T,>(go: (onEvent: (e: AgentEvent) => void, signal: AbortSignal) => Promise<T>): Promise<Ran<T>> => {
    ctl.current?.abort();
    const me = new AbortController();
    ctl.current = me;
    const mine = () => ctl.current === me && !me.signal.aborted;
    dispatch({ type: "start" });
    try {
      const value = await go((e) => mine() && dispatch(e), me.signal);
      return mine() ? { ok: true, value } : { ok: false, error: null };
    } catch (e) {
      if (!mine() || isAbort(e)) return { ok: false, error: null };
      const message = e instanceof Error ? e.message : String(e);
      dispatch({ type: "fail", message });
      return { ok: false, error: message };
    }
  }, []);
  const finish = useCallback((outcome: Outcome, answer?: string) => dispatch({ type: "finish", outcome, answer }), []);
  /** Учебный пример: не ответ модели, а заготовка дела — лента печатает его с такой пометкой. */
  const example = useCallback((answer: string, text: string) => {
    ctl.current?.abort();
    ctl.current = null;
    dispatch({ type: "example", answer, text });
  }, []);
  /** Отменить запуск и убрать ленту (другое дело). */
  const cancel = useCallback(() => {
    ctl.current?.abort();
    ctl.current = null;
    dispatch({ type: "clear" });
  }, []);
  return { tape, run, finish, example, cancel };
}

function useReducedMotion(): boolean {
  const query = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;
  const [reduce, setReduce] = useState(() => !!query?.matches);
  useEffect(() => {
    if (!query) return;
    const on = () => setReduce(query.matches);
    query.addEventListener("change", on);
    return () => query.removeEventListener("change", on);
  }, [query]);
  return reduce;
}

/** Сколько знаков текста показано сейчас: догоняет full группами знаков; при «уменьшить движение» — сразу всё. */
export function useTypewriter(full: string): { shown: number; typing: boolean } {
  const reduce = useReducedMotion();
  const [shown, setShown] = useState(0);
  const target = useRef(full);
  const prev = useRef(full);
  useEffect(() => {
    target.current = full;
    if (full === prev.current) return;
    const before = prev.current;
    prev.current = full;
    setShown((s) => keepShown(before, full, s));
  }, [full]);
  const behind = !reduce && shown < full.length;
  useEffect(() => {
    if (!behind) return;
    let last = 0;
    let raf = requestAnimationFrame(function tick(now) {
      if (now - last >= TICK_MS) {
        last = now;
        setShown((s) => {
          const b = target.current.length - s;
          return b > 0 ? s + stepSize(b) : s;
        });
      }
      raf = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(raf);
  }, [behind]);
  const n = reduce ? full.length : Math.min(shown, full.length);
  return { shown: n, typing: n < full.length };
}

function useSeconds(t: Tape): number {
  const [now, setNow] = useState(Date.now());
  const running = t.status === "running";
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(id);
  }, [running]);
  return Math.max(0, Math.floor(((t.finishedAt ?? (running ? now : Date.now())) - t.startedAt) / 1000));
}

const mmss = (s: number) => `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;

const MARK: Partial<Record<ReadLine["tone"], string>> = { yes: "+", no: "−", ask: "?" };

export interface TeletypeProps {
  tape: Tape;
  /** Роль: «Детектив», «Эксперт по крови», «Сверка версии». */
  who: string;
  /** Текст для человека из (недописанного) ответа модели. */
  read: (answer: string) => ReadLine[];
  onRetry?: () => void;
  /** Строка под текстом: сколько версий видно и т. п. */
  foot?: (lines: ReadLine[], t: Tape) => ReactNode;
  /** Запуск закончен и текст допечатан: можно сменить ленту на итоговый вид. */
  onSettled?: () => void;
  testid?: string;
}

export function Teletype({ tape, who, read, onRetry, foot, onSettled, testid = "teletype" }: TeletypeProps) {
  const lines = read(tape.answer);
  const full = flatten(lines);
  const { shown, typing } = useTypewriter(full);
  const visible = revealLines(lines, shown);
  const secs = useSeconds(tape);
  const running = tape.status === "running";
  const draft = draftOf(tape);

  // прокрутка: лента идёт вниз за текстом, только если человек сам не отлистал вверх
  const body = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  useEffect(() => {
    stick.current = true;
  }, [tape.run]);
  useLayoutEffect(() => {
    const el = body.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [shown, tape.status, tape.run]);

  const settled = !running && !typing && tape.status !== "idle";
  useEffect(() => {
    if (settled) onSettled?.();
  }, [settled, tape.run]); // eslint-disable-line react-hooks/exhaustive-deps

  if (tape.status === "idle") return null;
  const caret = running || typing;
  return (
    <section
      className="tty"
      data-testid={testid}
      data-status={tape.status}
      data-source={tape.source}
      data-cached={tape.cached || undefined}
      data-typing={typing || undefined}
      data-draft={draft?.kind}
      aria-label={`${who}: ответ модели`}
      aria-busy={running}
    >
      <header className="tty-head">
        <b className="tty-who">{who}</b>
        <span className="tty-state" aria-live="polite" data-testid="teletype-status">
          {tapeStatus(tape)}
        </span>
        {tape.source === "model" && <span className="tty-time num">{mmss(secs)}</span>}
        <span className="tty-meta">
          {tape.source === "example" && <span className="tty-chip tty-chip--example">Учебный пример</span>}
          {tape.cached && <span className="tty-chip">из кэша</span>}
          {tape.model && tape.source === "model" && <span className="tty-model">{tape.model}</span>}
        </span>
      </header>
      <div
        className="tty-body"
        ref={body}
        aria-live="off"
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
        }}
      >
        {draft && (
          <p className={`tty-draft tty-draft--${draft.kind}`} data-testid="teletype-draft">
            {draft.text}
          </p>
        )}
        <div className="tty-text" data-testid="teletype-text">
          {visible.map((l, i) => (
            <p key={i} className={`tty-line tty-line--${l.tone}`}>
              {MARK[l.tone] && (
                <span className="tty-mark" aria-hidden="true">
                  {MARK[l.tone]}
                </span>
              )}
              {l.tag && <span className="tty-tag">{l.tag}</span>}
              <span>{l.text}</span>
              {caret && i === visible.length - 1 && <i className="tty-caret" aria-hidden="true" />}
            </p>
          ))}
          {caret && !visible.length && (
            <p className="tty-line tty-line--wait">
              {tape.answer ? "модель пишет служебную часть ответа" : tapeStatus(tape)}
              <i className="tty-caret" aria-hidden="true" />
            </p>
          )}
        </div>
      </div>
      {tape.status === "error" ? (
        <footer className="tty-foot tty-foot--error" role="alert">
          <span>
            {who} не ответил: {tape.error}
          </span>
          {onRetry && (
            <button type="button" className="btn btn--line" onClick={onRetry} data-testid="teletype-retry">
              Повторить
            </button>
          )}
        </footer>
      ) : (
        foot && <footer className="tty-foot">{foot(lines, tape)}</footer>
      )}
    </section>
  );
}
