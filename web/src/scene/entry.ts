// Вход в 3D с плана — общий для раздела «Место происшествия» и камеры сцены.
// Раздел меряет, где план нарисовал стены, и просит первый кадр сверху (cut). Камера ставит его и, когда кадр
// нарисован, отвечает ready; раздел растворяет план поверх этого кадра и даёт go — камера наклоняется
// к обзору или к улике (then). jump — сразу целевой кадр (сокращение движения, план не измерить).
// Каждый вход со своим ключом: повторное переключение или другой выбор не смешивают входы.
// Выход в план — обратный порядок: раздел меряет план и просит back; камера наклоняется в кадр сверху и отвечает top;
// раздел проявляет план поверх этого кадра. Передумали (снова «3D») — go: камера возвращается туда, где была.
import { create } from "zustand";
import type { PlanFrame } from "./cinema.ts";

export type EntryPhase = "cut" | "ready" | "go" | "jump" | "back" | "top" | "done";

export interface Entry {
  key: number;
  /** Стены плана на экране; null — плана не видно (jump). */
  frame: PlanFrame | null;
  /** Куда подвести камеру после наклона: id улики или null — стандартный обзор. */
  then: string | null;
  phase: EntryPhase;
}

export const useEntry = create<{ entry: Entry | null; n: number }>(() => ({ entry: null, n: 0 }));

function start(frame: PlanFrame | null, then: string | null, phase: EntryPhase): number {
  const key = useEntry.getState().n + 1;
  useEntry.setState({ n: key, entry: { key, frame, then, phase } });
  return key;
}

/** Первый кадр сверху по плану; дальше ready → go. */
export const requestEntry = (frame: PlanFrame, then: string | null) => start(frame, then, "cut");
/** Сразу целевой кадр, без наклона. */
export const jumpEntry = (then: string | null) => start(null, then, "jump");
/** Выход в план: камера наклоняется в кадр сверху по плану (frame) и отвечает top. */
export const requestExit = (frame: PlanFrame) => start(frame, null, "back");

/** Идёт выход в план: камера летит в кадр сверху или уже стоит в нём под проявляющимся планом. */
export const exiting = () => {
  const p = useEntry.getState().entry?.phase;
  return p === "back" || p === "top";
};

/** Перевести вход key в phase; чужой (устаревший) ключ ничего не меняет. */
export function entryPhase(key: number, phase: EntryPhase): void {
  const e = useEntry.getState().entry;
  if (e && e.key === key && e.phase !== phase) useEntry.setState({ entry: { ...e, phase } });
}

/** Вход ещё идёт: камера не должна начинать свои перелёты (общий план при открытии дела). */
export const entryPending = () => {
  const e = useEntry.getState().entry;
  return !!e && e.phase !== "done";
};

export const clearEntry = () => useEntry.setState({ entry: null });

// для сквозных тестов: фаза входа видна из Playwright
if (typeof window !== "undefined") (window as unknown as { nitEntry: typeof useEntry }).nitEntry = useEntry;
