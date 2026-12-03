// Состояние доски, которое не хранится на сервере: фильтры, выбранная нить, режим «протянуть нить».
// Выбор карточки — в общем store сцены (useScene.select), чтобы доска, сцена и панели слышали друг друга.
import { create } from "zustand";
import type { ChemMatch, PresumptiveResult } from "../types/generated";

export interface ChemComputed {
  match: ChemMatch | null;
  presumptive: PresumptiveResult[];
}

export interface BoardStore {
  hideProposed: boolean;
  /** 0 — показывать всё; 1 или 2 — только карточки в стольких шагах по нитям от выбранной. */
  focusDepth: 0 | 1 | 2;
  threadId: string | null;
  /** Откуда тянем нить: следующая выбранная карточка станет вторым концом. */
  linkFrom: string | null;
  /** Новая нить ждёт вида и заметки. */
  draft: { from: string; to: string } | null;
  /** Последний выбор пришёл с доски: не надо прокручивать к карточке, по которой только что кликнули. */
  pickedOnBoard: string | null;
  /** Результаты химика по образцам (сцена хранит брызги в useScene.bpa и drips). */
  chem: Record<string, ChemComputed>;
  setHideProposed: (on: boolean) => void;
  setFocusDepth: (d: 0 | 1 | 2) => void;
  selectThread: (id: string | null) => void;
  startLink: (from: string | null) => void;
  setDraft: (d: { from: string; to: string } | null) => void;
  markPicked: (id: string | null) => void;
  setChem: (sampleId: string, r: ChemComputed) => void;
  /** Другое дело: сбросить всё, что относилось к прошлому. */
  reset: () => void;
}

export const useBoard = create<BoardStore>((set) => ({
  hideProposed: false,
  focusDepth: 0,
  threadId: null,
  linkFrom: null,
  draft: null,
  pickedOnBoard: null,
  chem: {},
  setHideProposed: (on) => set({ hideProposed: on }),
  setFocusDepth: (d) => set({ focusDepth: d }),
  selectThread: (id) => set({ threadId: id }),
  startLink: (from) => set({ linkFrom: from, threadId: null }),
  setDraft: (d) => set({ draft: d, linkFrom: null }),
  markPicked: (id) => set({ pickedOnBoard: id }),
  setChem: (sampleId, r) => set((s) => ({ chem: { ...s.chem, [sampleId]: r } })),
  reset: () => set({ threadId: null, linkFrom: null, draft: null, pickedOnBoard: null, chem: {}, focusDepth: 0 }),
}));

/** Кто подтверждает и протягивает нити. Учётных записей в MVP нет: подпись одна. */
export const AUTHOR = "эксперт";
