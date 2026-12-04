// Рабочее место внутри дела: какой раздел открыт, какой вид в каждом разделе, выбранная ячейка матрицы,
// раскрыта ли шкала времени и куда вернуться после перехода в сцену. Переход между разделами ничего не сбрасывает:
// разделы остаются смонтированными, прокрутка каждого запоминается здесь.
import { create } from "zustand";
import type { InspectorItem } from "./inspector";
import type { MaterialsView, PlaceView, Route, Section, VersionsView } from "./route.ts";

/** Откуда пришли в сцену: подпись кнопки возврата, адрес, прокрутка и что было открыто в панели. */
export interface ReturnPoint {
  label: string;
  route: Route;
  scroll: number;
  inspector: InspectorItem | null;
}

export interface WorkspaceStore {
  section: Section;
  placeView: PlaceView;
  materialsView: MaterialsView;
  versionsView: VersionsView;
  cell: string | null;
  timelineOpen: boolean;
  returnTo: ReturnPoint | null;
  scroll: Partial<Record<Section, number>>;
  setSection: (s: Section) => void;
  setPlaceView: (v: PlaceView) => void;
  setMaterialsView: (v: MaterialsView) => void;
  setVersionsView: (v: VersionsView) => void;
  setCell: (cell: string | null) => void;
  setTimelineOpen: (on: boolean) => void;
  setReturn: (r: ReturnPoint | null) => void;
  saveScroll: (s: Section, top: number) => void;
  /** Другое дело: всё рабочее место — с начала. */
  reset: () => void;
}

const INITIAL = {
  section: "place" as Section,
  placeView: "plan" as PlaceView,
  materialsView: "list" as MaterialsView,
  versionsView: "matrix" as VersionsView,
  cell: null,
  timelineOpen: false,
  returnTo: null,
  scroll: {},
};

export const useWorkspace = create<WorkspaceStore>((set) => ({
  ...INITIAL,
  setSection: (section) => set({ section }),
  setPlaceView: (placeView) => set({ placeView }),
  setMaterialsView: (materialsView) => set({ materialsView }),
  setVersionsView: (versionsView) => set({ versionsView }),
  setCell: (cell) => set({ cell }),
  setTimelineOpen: (timelineOpen) => set({ timelineOpen }),
  setReturn: (returnTo) => set({ returnTo }),
  saveScroll: (s, top) => set((w) => ({ scroll: { ...w.scroll, [s]: top } })),
  reset: () => set({ ...INITIAL, scroll: {} }),
}));

/** Вид, который показывает раздел сейчас. */
export function viewOf(w: Pick<WorkspaceStore, "placeView" | "materialsView" | "versionsView">, s: Section): string | null {
  return s === "place" ? w.placeView : s === "materials" ? w.materialsView : s === "versions" ? w.versionsView : null;
}

if (typeof window !== "undefined") (window as unknown as { nitWorkspace: typeof useWorkspace }).nitWorkspace = useWorkspace;
