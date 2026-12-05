// Перестановка мебели своего дела (задание 23): кнопки панели, перетаскивание на плане и щелчок «Переставить на плане»
// идут сюда. Можно ли так поставить, решает сервер (backend/layout.py): стены, соседи, опоры, потолок. На невозможное
// он отвечает 422 с причиной — она показывается в панели, а предмет остаётся на прежнем месте.
import { create } from "zustand";
import { api } from "../api/client";
import { navigate } from "../app/navigate";
import { usePlacing } from "../state/edit";
import { useSim } from "../state/sim";
import { useWorkspace } from "../state/workspace";
import type { Case, Furniture, FurniturePatch } from "../types/generated";
import { switchPlaceView } from "./placeSwitch";

/** Часть стены: не переставляются. */
export const FIXED = new Set(["door", "window"]);
/** На верх этих предметов можно поставить другой (как CARRIERS в backend/layout.py). */
export const CARRIERS = new Set(["desk", "table", "bed", "cabinet", "shelf", "bench", "appliance", "device", "step", "landing", "fume_hood"]);
/** Эти висят на стене (WALL_MOUNT). */
export const WALL_MOUNT = new Set(["cabinet", "shelf", "tv", "device"]);

export const movable = (f: Furniture) => !FIXED.has(f.model ?? "");

/** Куда можно поставить предмет: пол, стена (навесной), верх другой мебели. Окончательно решает сервер. */
export function supportsFor(c: Case, f: Furniture): { id: string; label: string }[] {
  const out = [{ id: "floor", label: "на пол" }];
  if (WALL_MOUNT.has(f.model ?? "")) out.push({ id: "wall", label: "на стену" });
  for (const o of c.furniture) {
    if (o.id === f.id || !CARRIERS.has(o.model ?? "")) continue;
    out.push({ id: o.id, label: `на «${o.label}»` });
  }
  return out;
}

interface FurnitureEditStore {
  id: string | null;
  busy: boolean;
  error: string | null;
  notes: string[];
  restsOn: string | null;
}

export const useFurnitureEdit = create<FurnitureEditStore>(() => ({ id: null, busy: false, error: null, notes: [], restsOn: null }));

/** Переставить: true — сервер принял, дело перечитано; false — причина в useFurnitureEdit.error. */
export async function moveFurniture(c: Case, id: string, patch: Partial<FurniturePatch>, reload: () => Promise<unknown>): Promise<boolean> {
  useFurnitureEdit.setState({ id, busy: true, error: null });
  try {
    const r = await api.moveFurniture(c.id, id, patch);
    await reload();
    // расчёт сценария сделан для прежней обстановки
    if (useSim.getState().result) useSim.getState().setResult(null);
    useFurnitureEdit.setState({ id, busy: false, notes: r.notes, restsOn: r.restsOn });
    return true;
  } catch (e) {
    useFurnitureEdit.setState({ id, busy: false, error: e instanceof Error ? e.message : String(e), notes: [] });
    return false;
  }
}

/** «Переставить на плане»: план, режим щелчка; щелчок ставит центр предмета в точку. */
export function startFurnitureMove(id: string, label: string): void {
  const w = useWorkspace.getState();
  if (w.section !== "place") navigate({ section: "place", view: "plan", sel: id }, "push");
  else if (w.placeView !== "plan") void switchPlaceView("plan");
  usePlacing.getState().start({ mode: "furniture", id, label });
}
