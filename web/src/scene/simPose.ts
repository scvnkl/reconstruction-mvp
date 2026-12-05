// Где предмет сценария в момент t: положение берётся из траекторий, посчитанных сервером (backend/simulate.py).
// Здесь ничего не считается заново — только выбор шага и линейная подстановка между соседними точками траектории.
// Время — то же, что у плеера: секунды от startClock. До первого шага предмет стоит, где стоял; после последнего —
// там, где шаг его оставил.
import type { SimPose, SimStep, SimulationResult } from "../types/generated";

/** Шаги одного предмета по времени начала. */
export function stepsOf(steps: SimStep[], objectId: string): SimStep[] {
  return steps.filter((s) => s.objectId === objectId && s.track.length > 0).sort((a, b) => a.track[0].t - b.track[0].t);
}

const lerp = (a: number, b: number, k: number) => a + (b - a) * k;

/** Положение по одной траектории в момент t (до начала — первая точка, после конца — последняя). */
export function poseOnTrack(track: SimPose[], t: number): SimPose {
  if (t <= track[0].t) return track[0];
  const last = track[track.length - 1];
  if (t >= last.t) return last;
  // точки идут по времени: двоичный поиск соседей
  let lo = 0;
  let hi = track.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (track[mid].t <= t) lo = mid;
    else hi = mid;
  }
  const a = track[lo];
  const b = track[hi];
  const k = b.t > a.t ? (t - a.t) / (b.t - a.t) : 1;
  return {
    t,
    centerMm: [lerp(a.centerMm[0], b.centerMm[0], k), lerp(a.centerMm[1], b.centerMm[1], k), lerp(a.centerMm[2], b.centerMm[2], k)],
    yawDeg: lerp(a.yawDeg, b.yawDeg, k),
    pitchDeg: lerp(a.pitchDeg, b.pitchDeg, k),
    rollDeg: lerp(a.rollDeg, b.rollDeg, k),
  };
}

/** Положение предмета в момент t по всем его шагам; null — предмет в сценарии не участвует. */
export function poseAt(steps: SimStep[], objectId: string, t: number | null): SimPose | null {
  const own = stepsOf(steps, objectId);
  if (!own.length) return null;
  if (t === null) return own[0].track[0];
  let cur = own[0];
  for (const s of own) if (s.track[0].t <= t) cur = s;
  return poseOnTrack(cur.track, t);
}

/** Начальное положение предмета: первая точка первого его шага — там, где он стоит в деле. */
export const startPose = (steps: SimStep[], objectId: string): SimPose | null => stepsOf(steps, objectId)[0]?.track[0] ?? null;

/** Предметы сценария, по порядку первого появления. */
export function movedIds(result: SimulationResult | null): string[] {
  if (!result) return [];
  return [...new Set(result.steps.filter((s) => s.track.length).map((s) => s.objectId))];
}

/** Отрезки, где плеер идёт в реальном времени: иначе бросок проскочит за один кадр. */
export function simSpans(result: SimulationResult | null): [number, number][] {
  if (!result) return [];
  return result.steps
    .filter((s) => s.track.length)
    .map((s): [number, number] => [s.track[0].t, s.track[s.track.length - 1].t + 0.5])
    .sort((a, b) => a[0] - b[0]);
}

/** Начало и конец сценария на шкале плеера. */
export function simWindow(result: SimulationResult | null): [number, number] | null {
  const spans = simSpans(result);
  if (!spans.length) return null;
  return [Math.min(...spans.map((s) => s[0])), Math.max(...spans.map((s) => s[1]))];
}

/** Путь центра предмета на плане (x, z) по шагам — для пунктира на плане. */
export function planPath(steps: SimStep[], objectId: string): [number, number][] {
  return stepsOf(steps, objectId).flatMap((s) => s.track.map((p): [number, number] => [p.centerMm[0], p.centerMm[2]]));
}
