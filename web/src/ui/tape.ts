// Лента агента как данные: что пришло от модели, что решил страж, чем кончился запуск.
// Без React: её проверяют node --test. Рисует ленту ui/Teletype.tsx.
import type { AgentEvent } from "../types/generated";

/** Итог запуска словами для человека: принято стражем, ручной режим, не принято. */
export interface Outcome {
  tone: "ok" | "manual" | "bad";
  text: string;
}

export interface Tape {
  /** Номер запуска: новый запуск — новая лента. */
  run: number;
  status: "idle" | "running" | "done" | "error";
  /** Откуда текст: модель (в том числе из кэша) или учебный пример дела. */
  source: "model" | "example";
  answer: string;
  /** Модель рассуждает: само рассуждение не хранится и не показывается. */
  thinking: boolean;
  cached: boolean;
  model: string | null;
  attempt: number;
  /** Решение стража по текущей попытке. */
  guard: { passed: boolean; errors: number } | null;
  startedAt: number;
  finishedAt: number | null;
  outcome: Outcome | null;
  error: string | null;
}

export type Control =
  | { type: "start" }
  | { type: "finish"; outcome: Outcome; answer?: string }
  | { type: "fail"; message: string }
  | { type: "example"; answer: string; text: string }
  | { type: "clear" };

export const idle = (run = 0): Tape => ({
  run,
  status: "idle",
  source: "model",
  answer: "",
  thinking: false,
  cached: false,
  model: null,
  attempt: 0,
  guard: null,
  startedAt: Date.now(),
  finishedAt: null,
  outcome: null,
  error: null,
});

export function tapeReduce(t: Tape, a: AgentEvent | Control): Tape {
  switch (a.type) {
    case "start":
      return { ...idle(t.run + 1), status: "running" };
    case "clear":
      return idle(t.run);
    case "example":
      return { ...idle(t.run + 1), status: "done", source: "example", answer: a.answer, finishedAt: Date.now(), outcome: { tone: "ok", text: a.text } };
    case "finish":
      // маршрут без потока (старый сервер) прислал только итог: его текст и печатаем
      return t.status === "running" ? { ...t, status: "done", finishedAt: Date.now(), outcome: a.outcome, answer: t.answer || a.answer || "" } : t;
    case "fail":
      return t.status === "running" ? { ...t, status: "error", finishedAt: Date.now(), error: a.message } : t;
  }
  // события модели — только пока запуск идёт: поздний кусочек после итога ленту не меняет
  if (t.status !== "running") return t;
  switch (a.type) {
    case "stage": {
      const attempt = a.attempt ?? 1;
      // повтор после стража — с чистого листа: модель пишет ответ заново
      return attempt > t.attempt && attempt > 1
        ? { ...t, model: a.model ?? t.model, attempt, answer: "", thinking: false, guard: null }
        : { ...t, model: a.model ?? t.model, attempt };
    }
    case "delta":
      if (a.kind === "think") return t.thinking ? t : { ...t, thinking: true };
      return { ...t, answer: t.answer + (a.text ?? ""), cached: t.cached || !!a.cached };
    case "guard":
      return { ...t, guard: { passed: !!a.passed, errors: (a.errors ?? []).length } };
    default:
      return t;
  }
}

/** Что делает агент сейчас — одной строкой в шапке ленты. */
export function tapeStatus(t: Tape): string {
  if (t.status === "error") return "не ответил";
  if (t.status === "done") return t.outcome?.text ?? "готово";
  if (t.status !== "running") return "";
  if (t.guard?.passed) return "страж принял ответ, сохраняю";
  if (t.guard) return `страж нашёл нарушения (${t.guard.errors}) — ответ уйдёт на исправление`;
  if (t.attempt > 1) return t.answer ? "пишет исправленный ответ" : "страж вернул ответ — модель пишет заново";
  if (t.answer) return t.cached ? "повторяет ответ из кэша" : "пишет ответ";
  if (t.thinking) return "обдумывает ответ";
  return "ждёт первые слова модели";
}

/** Пометка текста: черновик до решения стража, принято или не принято после. */
export function draftOf(t: Tape): { kind: "draft" | "ok" | "bad" | "example"; text: string } | null {
  if (t.source === "example") return { kind: "example", text: "учебный пример, не ответ модели" };
  if (!t.answer) return null;
  if (t.status === "running") return t.guard?.passed ? { kind: "ok", text: "принято стражем" } : { kind: "draft", text: "черновик — страж ещё не проверил" };
  if (t.status === "done") return t.outcome?.tone === "ok" ? { kind: "ok", text: "принято стражем" } : { kind: "bad", text: "не принято" };
  return { kind: "bad", text: "оборвано" };
}

