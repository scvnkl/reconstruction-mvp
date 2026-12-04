// «План / 3D» раздела «Место происшествия»: переключение вида и «Показать в 3D / на плане» у улики.
// В 3D с плана первый кадр сцены — вид сверху, совпадающий с планом (scene/entry.ts, cinema.planTop). План лежит
// поверх, пока этот кадр не нарисован, затем растворяется, и камера наклоняется к обзору или подходит к улике.
// Обратно — в обратном порядке: камера облетает к южной стороне и поднимается в тот же кадр сверху, затем план
// проявляется поверх него. Выбор, момент и версия не трогаются. При «уменьшить движение» —
// сразу целевой кадр, без смешения и наклона. Новое переключение отменяет незаконченное, уход из раздела — тоже.
import { create } from "zustand";
import { setView } from "../app/navigate";
import { reducedMotion } from "../app/transitions";
import type { PlanFrame } from "../scene/cinema.ts";
import { clearEntry, entryPhase, exiting, jumpEntry, requestEntry, requestExit, useEntry } from "../scene/entry.ts";
import { hasWebGL } from "../scene/modes";
import { useScene } from "../state/scene";
import type { PlaceView } from "../state/route.ts";
import { useWorkspace } from "../state/workspace";

export interface Stage {
  /** Сцена 3D смонтирована (дальше живёт скрытой). */
  mounted: boolean;
  /** Скрытая сцена рисует кадры: готовит первый кадр перед показом. */
  warm: boolean;
  /** Смешение: to3d — план растворяется поверх сцены, toPlan — проявляется поверх неё;
   * prePlan — план уже разложен (его можно измерить), но прозрачен, пока камера выравнивается под него. */
  blend: "to3d" | "toPlan" | "prePlan" | null;
  /** Куда идёт переключение: переключатель показывает его сразу. */
  target: PlaceView | null;
  /** Улика, которую только что показали на плане: метка коротко пульсирует. */
  ping: { id: string; n: number } | null;
}

export const useStage = create<Stage>(() => ({ mounted: false, warm: false, blend: null, target: null, ping: null }));

/** Смешение плана и сцены, мс. */
export const BLEND_MS = 320;

const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
const until = (ok: () => boolean, ms: number) =>
  new Promise<boolean>((done) => {
    const t0 = performance.now();
    const step = () => (ok() ? done(true) : performance.now() - t0 > ms ? done(false) : requestAnimationFrame(step));
    step();
  });

/** Где план нарисовал стены помещения: доли поля раздела. null — плана не видно. */
export function measurePlan(): PlanFrame | null {
  const stage = document.querySelector<HTMLElement>("[data-testid=place-stage]");
  const walls = stage?.querySelector<SVGGraphicsElement>("[data-testid=place-plan] .siteplan-walls");
  if (!stage || !walls) return null;
  const s = stage.getBoundingClientRect();
  const r = walls.getBoundingClientRect();
  if (s.width < 1 || s.height < 1 || r.width < 1 || r.height < 1) return null;
  return { x: (r.left - s.left) / s.width, y: (r.top - s.top) / s.height, w: r.width / s.width, h: r.height / s.height };
}

/** Есть ли объёмная сцена: WebGL есть и сцена не ушла в план из-за сбоя. */
export const can3d = () => hasWebGL() && useScene.getState().activeMode !== "plan";

let seq = 0;

/** Переключить вид; then — улика, к которой подойти камере после наклона (иначе стандартный обзор). */
export async function switchPlaceView(next: PlaceView, then: string | null = null): Promise<void> {
  const my = ++seq;
  const mine = () => my === seq;
  const here = () => mine() && useWorkspace.getState().section === "place";
  const from = useWorkspace.getState().placeView;
  let key = 0;
  let done = false;
  useStage.setState({ target: next, blend: null });
  try {
    if (next === "plan") {
      // незаконченный вход (кадр сверху ещё готовят) отменяется; начатый наклон — нет: камера получит его в своём
      // кадре, а уход в план всё равно остановит перелёт. Иначе быстрый возврат в 3D оставил бы камеру сверху.
      const e = useEntry.getState().entry;
      if (e && (e.phase === "cut" || e.phase === "ready")) clearEntry();
      if (from === "3d" && !reducedMotion()) {
        // камера выравнивается под план: облёт и подъём в кадр сверху, совпадающий с ним
        if (can3d() && useStage.getState().mounted) {
          useStage.setState({ blend: "prePlan" });
          await until(() => !here() || measurePlan() !== null, 600);
          if (!here()) return;
          const frame = measurePlan();
          if (frame) {
            key = requestExit(frame);
            await until(() => !here() || useEntry.getState().entry?.key !== key || useEntry.getState().entry?.phase === "top", 4500);
            if (!here()) return;
          }
        }
        useStage.setState({ blend: "toPlan" });
        await pause(BLEND_MS);
        if (!here()) return;
      }
      setView("place", "plan");
      if (key) entryPhase(key, "done");
      done = true;
      return;
    }
    if (from === "3d") {
      // передумали посреди выхода в план — камера возвращается туда, где была
      const e = useEntry.getState().entry;
      if (e && exiting()) entryPhase(e.key, "go");
      return void (done = true);
    }
    // без объёмной сцены вид «3D» — план сверху с объяснением (SceneView)
    if (!can3d()) {
      setView("place", "3d");
      return void (done = true);
    }
    const fresh = !useStage.getState().mounted;
    const frame = measurePlan();
    if (!frame || reducedMotion()) {
      jumpEntry(then);
      useStage.setState({ mounted: true });
      setView("place", "3d");
      return void (done = true);
    }
    key = requestEntry(frame, then);
    useStage.setState({ mounted: true, warm: true });
    // план виден, пока сцена не нарисовала кадр сверху. Уход из раздела отменяет переход сразу: скрытая сцена
    // кадров не рисует, и без этого переход доиграл бы сам, если вернуться в раздел до конца ожидания
    await until(() => !here() || useEntry.getState().entry?.key !== key || useEntry.getState().entry?.phase !== "cut", fresh ? 6000 : 2500);
    if (!here()) return;
    useStage.setState({ blend: "to3d" });
    await pause(BLEND_MS);
    if (!here()) return;
    setView("place", "3d");
    entryPhase(key, "go");
    done = true;
  } finally {
    if (mine()) {
      useStage.setState({ target: null, blend: null, warm: false });
      // прерванный вход не держит камеру в кадре сверху
      if (!done && key && useEntry.getState().entry?.key === key) clearEntry();
    }
  }
}

/** Другое дело: незаконченный переход не доигрывается на нём, сцена монтируется заново. */
export function cancelSwitch(): void {
  seq++;
  clearEntry();
  useStage.setState({ mounted: false, warm: false, blend: null, target: null, ping: null });
}

/** «Показать в 3D»: план → кадр сверху → камера подходит к улике. Без 3D остаётся план (кнопку не показывают). */
export function showIn3d(id: string): void {
  useScene.getState().select(id);
  void switchPlaceView("3d", id);
}

/** «Показать на плане»: план проявляется, выбранная метка коротко пульсирует. */
export function showOnPlan(id: string): void {
  useScene.getState().select(id);
  // кольцо — когда план уже на экране: до этого камера выравнивается под него и план прозрачен
  void switchPlaceView("plan").then(() => {
    if (useWorkspace.getState().placeView === "plan") useStage.setState((s) => ({ ping: { id, n: (s.ping?.n ?? 0) + 1 } }));
  });
}

// для сквозных тестов: идёт ли переключение
if (typeof window !== "undefined") (window as unknown as { nitStage: typeof useStage }).nitStage = useStage;
