// Кинематографичный перелёт камеры: дуга вверх между кадрами, плавный разгон и торможение,
// взгляд немного опережает движение (как у оператора на кране). Чистые функции: проверяются node --test.
export type V3 = [number, number, number];
export interface Shot {
  eye: V3;
  target: V3;
}

export const easeInOutCubic = (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2);
export const easeOutCubic = (k: number) => 1 - (1 - k) ** 3;
const lerp = (a: V3, b: V3, k: number): V3 => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
const dist = (a: V3, b: V3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** Длительность перелёта, мс: короткий шаг — около секунды, через всю комнату — до 2,4 с. */
export function flightMs(from: Shot, to: Shot): number {
  const d = dist(from.eye, to.eye) + 0.5 * dist(from.target, to.target);
  return Math.round(Math.min(2400, Math.max(1000, 900 + d * 260)));
}

/** Кадр перелёта в момент k ∈ [0, 1]. */
export function shotAt(from: Shot, to: Shot, k: number): Shot {
  const q = Math.min(1, Math.max(0, k));
  const e = easeInOutCubic(q);
  const lift = Math.min(1.2, dist(from.eye, to.eye) * 0.22) * Math.sin(Math.PI * e);
  const eye = lerp(from.eye, to.eye, e);
  eye[1] += lift;
  // взгляд разворачивается чуть раньше, чем камера доезжает
  const target = lerp(from.target, to.target, easeOutCubic(q));
  return { eye, target };
}

/** Общий план для начала дела: камера выше и дальше обзорной, повёрнута вокруг комнаты. */
export function establishing(overview: Shot): Shot {
  const [tx, ty, tz] = overview.target;
  const dx = overview.eye[0] - tx;
  const dz = overview.eye[2] - tz;
  const a = -0.75; // ~43° по кругу
  const r = Math.hypot(dx, dz) * 1.45;
  const ang = Math.atan2(dz, dx) + a;
  return {
    eye: [tx + Math.cos(ang) * r, ty + (overview.eye[1] - ty) * 1.9, tz + Math.sin(ang) * r],
    target: [tx, ty - 0.3, tz],
  };
}
