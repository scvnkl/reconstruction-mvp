// Постановка и перенос метки улики на плане своего дела (задание 22): из любого раздела — на «План» и в режим щелчка.
import { navigate } from "../app/navigate";
import { usePlacing } from "../state/edit";
import { useInspector } from "../state/inspector";
import { useWorkspace } from "../state/workspace";
import { switchPlaceView } from "./placeSwitch";

function toPlan(sel?: string) {
  const w = useWorkspace.getState();
  if (w.section !== "place") navigate({ section: "place", view: "plan", ...(sel ? { sel } : {}) }, "push");
  else if (w.placeView !== "plan") void switchPlaceView("plan");
}

/** Новая метка: план, режим щелчка, форма в контекстной панели. */
export function startNewMark(): void {
  toPlan();
  usePlacing.getState().start({ mode: "new" });
  useInspector.getState().open({ kind: "mark" });
}

/** Перенести метку: план, режим щелчка; щелчок сразу сохраняет новую точку. */
export function startMove(id: string, label: string): void {
  toPlan(id);
  usePlacing.getState().start({ mode: "move", id, label });
}

// Панель ушла с формы новой метки (закрыли, выбрали другое) — режим щелчка выключается.
useInspector.subscribe((s, prev) => {
  if (prev.item?.kind === "mark" && s.item?.kind !== "mark" && usePlacing.getState().placing?.mode === "new") usePlacing.getState().stop();
});
