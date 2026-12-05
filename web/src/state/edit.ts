// Правка своего дела (задание 22): можно ли менять дело, как перечитать его после правки и постановка метки на плане.
// Показательные дела только читаются: кнопок правки в них нет, а сервер на правку ответит 403.
import { createContext, useContext } from "react";
import { create } from "zustand";

export interface CaseEdit {
  /** Своё дело: материалы и метки можно добавлять, менять и удалять. */
  own: boolean;
  /** Перечитать дело с сервера после правки. */
  reload: () => Promise<unknown>;
}

export const CaseEditContext = createContext<CaseEdit>({ own: false, reload: async () => undefined });
export const useCaseEdit = () => useContext(CaseEditContext);

/**
 * Режим щелчка по плану. new — новая метка (точка выбирается щелчком, потом форма), move — перенести метку id в точку щелчка,
 * furniture — переставить мебель id центром в точку щелчка, target — цель шага сценария (куда подвинули, бросили, уронили).
 */
export type Placing =
  | { mode: "new" }
  | { mode: "move"; id: string; label: string }
  | { mode: "furniture"; id: string; label: string }
  | { mode: "target"; stepId: string; label: string };

interface PlacingStore {
  placing: Placing | null;
  /** Точка новой метки на плане, мм: x и z (глубина). */
  point: [number, number] | null;
  /** Что сказать у плана: точка вне комнаты, ошибка сервера. */
  error: string | null;
  start: (p: Placing) => void;
  setPoint: (p: [number, number] | null) => void;
  setError: (e: string | null) => void;
  stop: () => void;
}

export const usePlacing = create<PlacingStore>((set) => ({
  placing: null,
  point: null,
  error: null,
  start: (placing) => set({ placing, point: null, error: null }),
  setPoint: (point) => set({ point, error: null }),
  setError: (error) => set({ error }),
  stop: () => set({ placing: null, point: null, error: null }),
}));
