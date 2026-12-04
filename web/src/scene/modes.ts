// Режимы сцены и переходы при сбоях: сплаты → меш → примитивы → план (без WebGL).
// Переход: файл не загрузился, WebGL недоступен, FPS ниже 20 дольше 3 с (docs/scene-and-visual.md).
import type { Case } from "../types/generated";
import type { SceneMode } from "../state/scene";

export const LOW_FPS = 20;
export const LOW_FPS_SECONDS = 3;

export const MODE_LABEL: Record<SceneMode, string> = {
  splat: "скан: сплаты",
  mesh: "скан: меш",
  primitives: "комната из примитивов",
  plan: "план сверху (без 3D)",
};

export interface ModeStep {
  mode: SceneMode;
  /** Почему предыдущие режимы пропущены, если пропущены. */
  skipped: string[];
}

let webgl: boolean | null = null;

/** Умеет ли браузер WebGL. Проверяется один раз: каждая проверка создаёт контекст, а их у страницы немного. */
export function hasWebGL(): boolean {
  if (webgl !== null) return webgl;
  try {
    const canvas = document.createElement("canvas");
    webgl = Boolean(canvas.getContext("webgl2") ?? canvas.getContext("webgl"));
  } catch {
    webgl = false;
  }
  return webgl;
}

/** Цепочка режимов, начиная с заказанного в деле. Режим без файла или без трёх контрольных точек пропускается. */
export function modeChain(c: Case, webgl: boolean): ModeStep[] {
  const skipped: string[] = [];
  if (!webgl) return [{ mode: "plan", skipped: ["WebGL недоступен"] }];
  const order: SceneMode[] = ["splat", "mesh", "primitives"];
  const start = order.indexOf(c.scene.mode);
  const out: ModeStep[] = [];
  const aligned = c.scene.controlPoints.length >= 3;
  for (const mode of order.slice(start < 0 ? 2 : start)) {
    if (mode === "splat" && !(c.scene.splatAsset && aligned)) {
      skipped.push(c.scene.splatAsset ? "сплаты: меньше трёх контрольных точек" : "сплаты: нет файла");
      continue;
    }
    if (mode === "mesh" && !(c.scene.meshAsset && aligned)) {
      skipped.push(c.scene.meshAsset ? "меш: меньше трёх контрольных точек" : "меш: нет файла");
      continue;
    }
    out.push({ mode, skipped: [...skipped] });
  }
  out.push({ mode: "plan", skipped: [...skipped] });
  return out;
}
