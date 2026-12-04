// Общий store сцены, доски, шкалы времени и панелей. select(id) слушают все: доска подсвечивает карточку,
// сцена перелетает к объекту, панель показывает источник.
import { create } from "zustand";
import type { BpaResult, DripResult } from "../types/generated";

export type SceneMode = "splat" | "mesh" | "primitives" | "plan";

export interface SceneStore {
  selectedId: string | null;
  hoveredId: string | null;
  /** Секунды от startClock; null — момент не выбран (людей на сцене нет). */
  t: number | null;
  selectedHypothesisId: string | null;
  bpa: Record<string, BpaResult>;
  drips: Record<string, DripResult>;
  showBoardThreads: boolean;
  /** Какой режим сцены реально работает (после переходов при ошибках). */
  activeMode: SceneMode | null;
  modeReason: string | null;
  /** Камера в кинематографичном перелёте: сцена показывает кашетирующие полосы. */
  cinema: boolean;
  /** Плеер идёт (кнопка ▶ под сценой или «Событие версии»). */
  playing: boolean;
  /** Отрезки, где в сцене кто-то движется: плеер проходит их в реальном времени, а не 5 мин/с. */
  slowSpans: [number, number][];
  /** Событие выбранной версии: от первого движения до конца, и момент удара (секунды дела). Под ним — лупа плеера. */
  versionEvent: { hypothesisId: string; from: number; to: number; impactT: number } | null;
  /** Куда перелететь камере (мм дела): событие версии. n — счётчик, чтобы повторный показ той же точки тоже срабатывал. */
  focus: { at: [number, number, number]; radius: number; from?: [number, number]; n: number } | null;
  /** Момент пришёл из адреса вместе с версией: событие версии не переставляет плеер на своё начало. */
  holdT: boolean;
  /** Слои сцены: траектории брызг из расчёта эксперта и люди по времени. */
  layers: { bpa: boolean; people: boolean };
  /** Частота кадров 3D, когда она низкая: показывается только в «Слоях». */
  fps: number | null;
  select: (id: string | null) => void;
  hover: (id: string | null) => void;
  setT: (t: number | null) => void;
  selectHypothesis: (id: string | null) => void;
  setBpa: (r: BpaResult) => void;
  setDrip: (r: DripResult) => void;
  clearExperts: () => void;
  toggleBoardThreads: () => void;
  setActiveMode: (mode: SceneMode, reason?: string | null) => void;
  setCinema: (on: boolean) => void;
  setPlaying: (on: boolean) => void;
  setSlowSpans: (spans: [number, number][]) => void;
  setVersionEvent: (e: SceneStore["versionEvent"]) => void;
  focusOn: (at: [number, number, number], radius?: number, from?: [number, number]) => void;
  setHoldT: (on: boolean) => void;
  setLayer: (k: keyof SceneStore["layers"], on: boolean) => void;
  setFps: (fps: number | null) => void;
}

/** Что из выбранного показывает сцена: распечатка расчёта на доске (res__X) — это пятна или проба X. */
export const sceneIdOf = (id: string | null): string | null => (id?.startsWith("res__") ? id.slice(5) : id);

export const useScene = create<SceneStore>((set) => ({
  selectedId: null,
  hoveredId: null,
  t: null,
  selectedHypothesisId: null,
  bpa: {},
  drips: {},
  showBoardThreads: false,
  activeMode: null,
  modeReason: null,
  cinema: false,
  playing: false,
  slowSpans: [],
  versionEvent: null,
  focus: null,
  holdT: false,
  layers: { bpa: true, people: true },
  fps: null,
  select: (id) => set({ selectedId: id }),
  hover: (id) => set({ hoveredId: id }),
  setT: (t) => set({ t }),
  selectHypothesis: (id) => set({ selectedHypothesisId: id, holdT: false }),
  setBpa: (r) => set((s) => ({ bpa: { ...s.bpa, [r.patternId]: r } })),
  setDrip: (r) => set((s) => ({ drips: { ...s.drips, [r.patternId]: r } })),
  clearExperts: () => set({ bpa: {}, drips: {} }),
  toggleBoardThreads: () => set((s) => ({ showBoardThreads: !s.showBoardThreads })),
  setActiveMode: (mode, reason = null) => set({ activeMode: mode, modeReason: reason }),
  setCinema: (on) => set({ cinema: on }),
  setPlaying: (on) => set({ playing: on }),
  setSlowSpans: (spans) => set({ slowSpans: spans }),
  setVersionEvent: (e) => set({ versionEvent: e }),
  focusOn: (at, radius = 1000, from) => set((s) => ({ focus: { at, radius, from, n: (s.focus?.n ?? 0) + 1 } })),
  setHoldT: (on) => set({ holdT: on }),
  setLayer: (k, on) => set((s) => ({ layers: { ...s.layers, [k]: on } })),
  setFps: (fps) => set({ fps }),
}));

// Для сквозных тестов и отладки: состояние доступно из консоли и Playwright.
if (typeof window !== "undefined") (window as unknown as { nitScene: typeof useScene }).nitScene = useScene;
