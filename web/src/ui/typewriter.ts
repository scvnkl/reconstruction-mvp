// Темп ленты: текст модели проявляется короткими группами знаков, как на пишущей машинке.
// Чем больше текста пришло и ещё не показано, тем крупнее группа: лента догоняет модель примерно за секунду
// и не отстаёт от неё на долгом ответе. Модуль без React: его проверяют node --test.
import type { ReadLine } from "../api/readable.ts";

/** Шаг ленты, мс (~30 шагов в секунду). */
export const TICK_MS = 33;

/**
 * Сколько знаков показать за шаг при таком отставании: от 2 (спокойное чтение, ~60 знаков в секунду)
 * до 80 (ответ пришёл разом из кэша или без потока: 1200 знаков — за полторы секунды).
 */
export function stepSize(backlog: number): number {
  if (backlog <= 0) return 0;
  return Math.min(backlog, Math.min(80, Math.max(2, Math.ceil(backlog / 10))));
}

/** Длина общего начала двух строк. */
export function commonPrefix(a: string, b: string): number {
  const n = Math.min(a.length, b.length);
  let i = 0;
  while (i < n && a.charCodeAt(i) === b.charCodeAt(i)) i++;
  return i;
}

/**
 * Сколько показывать после того, как текст изменился. Дописался — показанное остаётся.
 * Изменилось уже показанное (модель пишет заново после стража, разбор поменял строку) — откатываемся
 * до общего начала: на экране не остаётся текста, которого в ответе больше нет.
 */
export function keepShown(prev: string, next: string, shown: number): number {
  return Math.min(shown, commonPrefix(prev, next), next.length);
}

/** Строки ленты одной строкой: по ней считаются показанные знаки. */
export const flatten = (lines: ReadLine[]) => lines.map((l) => l.text).join("\n");

/** Строки, видимые после n показанных знаков: последняя может быть обрезана. */
export function revealLines(lines: ReadLine[], n: number): ReadLine[] {
  const out: ReadLine[] = [];
  let left = n;
  for (const l of lines) {
    if (left <= 0) break;
    out.push(left >= l.text.length ? l : { ...l, text: l.text.slice(0, left) });
    left -= l.text.length + 1;
  }
  return out;
}
