// Какой материал открыт в карточке оригинала. Чип в любой панели — один клик до оригинала.
import { create } from "zustand";

interface SheetStore {
  /** ID материала или записи дела, у которой ищем материалы. */
  id: string | null;
  open: (id: string | null) => void;
}

export const useSheet = create<SheetStore>((set) => ({ id: null, open: (id) => set({ id }) }));
