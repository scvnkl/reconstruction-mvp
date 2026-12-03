// Какая вкладка нижней панели открыта. null — панель свёрнута до строки вкладок.
import { create } from "zustand";

export type DeskTab = "timeline" | "expert" | "statements" | "matrix" | "next" | "report";

interface DeskStore {
  tab: DeskTab | null;
  setTab: (tab: DeskTab | null) => void;
}

export const useDesk = create<DeskStore>((set) => ({ tab: null, setTab: (tab) => set({ tab }) }));
