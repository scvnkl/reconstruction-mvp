// Телетайп агента: что модель пишет прямо сейчас. Этапы и решения стража — строками ленты, рассуждение — бледно,
// текст ответа — как печатает модель, с кареткой. Для детектива сверху — названия версий, которые модель уже дописала.
// Это черновик на глазах у эксперта, а не вывод: принятое страж покажет в матрице после итога.
import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { titlesSoFar } from "../api/sse.ts";
import type { AgentEvent } from "../types/generated";
import "./teletype.css";

export interface Tape {
  lines: { text: string; tone: "stage" | "ok" | "bad" }[];
  think: string;
  answer: string;
  cached: boolean;
  model: string | null;
  startedAt: number;
}

const empty = (): Tape => ({ lines: [], think: "", answer: "", cached: false, model: null, startedAt: Date.now() });

/** Сколько последних знаков показывать: лента — окно в конец ответа, а не весь JSON. */
const TAIL = 520;
const THINK_TAIL = 240;

export function tapeReduce(t: Tape, e: AgentEvent | "reset"): Tape {
  if (e === "reset") return empty();
  switch (e.type) {
    case "stage":
      // повтор после стража — с чистого листа: модель пишет ответ заново
      return { ...t, model: e.model ?? t.model, answer: (e.attempt ?? 1) > 1 ? "" : t.answer, think: (e.attempt ?? 1) > 1 ? "" : t.think, lines: [...t.lines, { text: e.text ?? "", tone: "stage" }] };
    case "delta":
      return e.kind === "think"
        ? { ...t, think: t.think + (e.text ?? "") }
        : { ...t, answer: t.answer + (e.text ?? ""), cached: t.cached || !!e.cached };
    case "guard":
      return { ...t, lines: [...t.lines, { text: [e.text, ...(e.errors ?? []).slice(0, 3)].join(" · "), tone: e.passed ? "ok" : "bad" }] };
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

export function Teletype({ tape, who, running, showTitles = false }: { tape: Tape; who: string; running: boolean; showTitles?: boolean }) {
  const secs = useSeconds(tape.startedAt, running);
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    body.current?.scrollTo({ top: body.current.scrollHeight });
  }, [tape.answer, tape.think, tape.lines.length]);
  const titles = showTitles ? titlesSoFar(tape.answer) : [];
  const answer = tape.answer.length > TAIL ? "…" + tape.answer.slice(-TAIL) : tape.answer;
  const think = tape.think.length > THINK_TAIL ? "…" + tape.think.slice(-THINK_TAIL) : tape.think;
  return (
    <section className="tty" data-testid="teletype" data-running={running} aria-label={`${who}: ход ответа модели`}>
      <header className="tty-head">
        <span>{`┌─ ${who.toUpperCase()}${tape.model ? ` · ${tape.model}` : ""}${tape.cached ? " · из кэша" : ""} `}</span>
        <span className="tty-rule" aria-hidden="true" />
        <span className="num">{` ${mmss(secs)} · ${tape.answer.length} зн. ─┐`}</span>
      </header>
      <div className="tty-body" ref={body} aria-live="off">
        {tape.lines.map((l, i) => (
          <p key={i} className={`tty-line tty-line--${l.tone}`}>
            {l.tone === "ok" ? "✓ " : l.tone === "bad" ? "✗ " : "▸ "}
            {l.text}
          </p>
        ))}
        {think && <p className="tty-think">{think}</p>}
        <p className="tty-answer">
          {answer}
          {running && <span className="tty-caret" aria-hidden="true">█</span>}
        </p>
      </div>
      {showTitles && (
        <footer className="tty-foot" aria-live="polite" data-testid="teletype-titles">
          {titles.length ? (
            <>
              <b>Видно версий: {titles.length}</b>
              {titles.map((t, i) => (
                <span key={i}>{`${i + 1}. ${t}`}</span>
              ))}
            </>
          ) : (
            <span className="muted">{running ? "версии появятся здесь, как только модель допишет название" : "версий в ответе нет"}</span>
          )}
        </footer>
      )}
    </section>
  );
}
