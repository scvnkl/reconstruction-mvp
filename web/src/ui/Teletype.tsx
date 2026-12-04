// Лента агента: что модель пишет прямо сейчас, но ТЕКСТОМ. Модель отвечает JSON для стража и матрицы;
// лента показывает из него только текст (api/readable.ts): версии с обоснованиями и что проверить —
// у детектива, вердикт и выводы — у сверки. Сам JSON человек не видит: он сразу уходит в матрицу.
// Этапы и решения стража — короткими строками. Ход рассуждений модели — свёрнут, раскрывается по желанию.
// Это черновик на глазах у эксперта, а не вывод: принятое страж покажет в матрице после итога.
import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { detectiveText, type ReadLine, reviewText } from "../api/readable.ts";
import type { AgentEvent } from "../types/generated";
import "./teletype.css";

export interface Tape {
  lines: { text: string; tone: "stage" | "ok" | "bad"; detail?: string }[];
  think: string;
  answer: string;
  cached: boolean;
  model: string | null;
  startedAt: number;
}

const empty = (): Tape => ({ lines: [], think: "", answer: "", cached: false, model: null, startedAt: Date.now() });

/** Сколько последних знаков рассуждения держать в ленте. */
const THINK_TAIL = 1200;

export function tapeReduce(t: Tape, e: AgentEvent | "reset"): Tape {
  if (e === "reset") return empty();
  switch (e.type) {
    case "stage":
      // повтор после стража — с чистого листа: модель пишет ответ заново
      return { ...t, model: e.model ?? t.model, answer: (e.attempt ?? 1) > 1 ? "" : t.answer, think: (e.attempt ?? 1) > 1 ? "" : t.think, lines: [...t.lines, { text: e.text ?? "", tone: "stage" }] };
    case "delta":
      return e.kind === "think"
        ? { ...t, think: (t.think + (e.text ?? "")).slice(-THINK_TAIL) }
        : { ...t, answer: t.answer + (e.text ?? ""), cached: t.cached || !!e.cached };
    case "guard":
      // ошибки стража — технические (поля схемы): в строку только итог, подробности — под раскрытием
      return { ...t, lines: [...t.lines, { text: e.text ?? "", tone: e.passed ? "ok" : "bad", detail: (e.errors ?? []).slice(0, 5).join("\n") || undefined }] };
    default:
      return t;
  }
}

/** Лента и обработчик событий для api.*Live. */
export function useTape() {
  const [tape, dispatch] = useReducer(tapeReduce, undefined, empty);
  const onEvent = useCallback((e: AgentEvent) => dispatch(e), []);
  const reset = useCallback(() => dispatch("reset"), []);
  return { tape, onEvent, reset };
}

function useSeconds(from: number, running: boolean): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, [running]);
  return Math.max(0, Math.floor(((running ? now : Date.now()) - from) / 1000));
}

const mmss = (s: number) => `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
const MARK: Record<ReadLine["tone"], string> = { head: "■ ", text: "", yes: "+ ", no: "− ", ask: "? " };

export function Teletype({ tape, who, running, kind }: { tape: Tape; who: string; running: boolean; kind: "detective" | "review" }) {
  const secs = useSeconds(tape.startedAt, running);
  const body = useRef<HTMLDivElement>(null);
  const read = kind === "detective" ? detectiveText(tape.answer) : reviewText(tape.answer);
  useEffect(() => {
    body.current?.scrollTo({ top: body.current.scrollHeight });
  }, [tape.answer, tape.lines.length]);
  const versions = read.filter((l) => l.tone === "head").length;
  const last = tape.lines.at(-1);
  return (
    <section className="tty" data-testid="teletype" data-running={running} aria-label={`${who}: ход ответа модели`}>
      <header className="tty-head">
        <span>{`┌─ ${who.toUpperCase()}${tape.model ? ` · ${tape.model}` : ""}${tape.cached ? " · из кэша" : ""} `}</span>
        <span className="tty-rule" aria-hidden="true" />
        <span className="num">{` ${mmss(secs)} ─┐`}</span>
      </header>
      <div className="tty-body" ref={body} aria-live="off">
        {tape.lines.map((l, i) => (
          <div key={i} className={`tty-line tty-line--${l.tone}`}>
            {l.tone === "ok" ? "✓ " : l.tone === "bad" ? "✗ " : "▸ "}
            {l.text}
            {l.detail && (
              <details className="tty-detail">
                <summary>что именно</summary>
                <pre>{l.detail}</pre>
              </details>
            )}
          </div>
        ))}
        {tape.think && (
          <details className="tty-think" data-testid="teletype-think">
            <summary>ход рассуждений модели</summary>
            <p>{tape.think}</p>
          </details>
        )}
        <div className="tty-read" data-testid="teletype-text">
          {read.map((l, i) => (
            <p key={i} className={`tty-read-line tty-read-line--${l.tone}`}>
              {MARK[l.tone]}
              {l.text}
              {running && i === read.length - 1 && <span className="tty-caret" aria-hidden="true">█</span>}
            </p>
          ))}
          {!read.length && running && (
            <p className="tty-read-line tty-read-line--wait">
              {tape.answer ? "модель пишет служебную часть ответа…" : "модель думает…"}
              <span className="tty-caret" aria-hidden="true">█</span>
            </p>
          )}
        </div>
      </div>
      {(kind === "detective" || (!running && last)) && (
        <footer className="tty-foot" aria-live="polite" data-testid="teletype-titles">
          {!running && last && last.tone !== "stage" ? (
            // итог стража — внизу, на виду: строки этапов уехали вверх вместе с текстом
            <span className={`tty-line--${last.tone}`}>
              {last.tone === "ok" ? "✓ " : "✗ "}
              {last.text}
              {last.detail && (
                <details className="tty-detail">
                  <summary>что именно</summary>
                  <pre>{last.detail}</pre>
                </details>
              )}
            </span>
          ) : versions ? (
            <b>{`Видно версий: ${versions}. Как только страж примет ответ, они встанут в матрицу.`}</b>
          ) : (
            <span className="muted">{running ? "версии появятся здесь, как только модель допишет название" : "версий в ответе нет"}</span>
          )}
        </footer>
      )}
    </section>
  );
}
