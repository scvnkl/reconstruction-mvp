// Кинематографичный перелёт камеры: дуга вверх между кадрами, плавный разгон и торможение,
// взгляд немного опережает движение (как у оператора на кране). Чистые функции: проверяются node --test.
export type V3 = [number, number, number];
export interface Shot {
  eye: V3;
  target: V3;
  /** Угол обзора по вертикали, градусы. Без него — обычный объектив сцены (FOV). */
  fov?: number;
}

/** Объектив сцены по умолчанию, градусы по вертикали. */
export const FOV = 45;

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

// --- «План → 3D»: первый кадр сверху, затем наклон ----------------------------------------------------------

/** Где на экране нарисовано помещение (стены плана): доли поля сцены — x и w по ширине, y и h по высоте. */
export interface PlanFrame {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Камера сверху стоит над полом на столько высот комнаты: длинный объектив почти не «раздувает» верх стен. */
const TOP_HEIGHTS = 18;
const TOP_MAX_M = 70;
/** Камера не ровно в зените, а чуть к югу (+Z): верх кадра однозначно смотрит на север (−Z), как на плане. */
export const TOP_POLAR = 0.002;
const rad = (deg: number) => (deg * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * Первый кадр 3D при переходе с плана: вид сверху, совпадающий с планом по центру, ориентации и видимому масштабу.
 * Считается только из размеров помещения и того, где план нарисовал стены (frame), — без поправок под дело.
 * План: x вправо, z вниз; камера сверху с «верхом» к −Z даёт то же. Совпадает уровень пола (y = 0).
 * aspect — ширина поля сцены к высоте.
 */
export function planTop(roomMm: { width: number; height: number; depth: number }, f: PlanFrame, aspect: number): Shot {
  const w = roomMm.width * 0.001;
  const d = roomMm.depth * 0.001;
  // высот поля на метр пола: план держит пропорции, по ширине и глубине одно и то же — берём среднее
  const ppm = (f.h / d + (f.w * aspect) / w) / 2;
  const want = clamp(roomMm.height * 0.001 * TOP_HEIGHTS, 12, TOP_MAX_M);
  const fov = clamp(deg(2 * Math.atan(1 / (2 * want * ppm))), 4, FOV);
  const dist = 1 / (2 * ppm * Math.tan(rad(fov) / 2));
  // точка пола в центре кадра: центр стен на экране сдвинут от центра поля
  const tx = w / 2 + (aspect / 2 - (f.x + f.w / 2) * aspect) / ppm;
  const tz = d / 2 + (0.5 - (f.y + f.h / 2)) / ppm;
  return { eye: [tx, dist * Math.cos(TOP_POLAR), tz + dist * Math.sin(TOP_POLAR)], target: [tx, 0, tz], fov };
}

interface Sph {
  r: number;
  polar: number;
  az: number;
}
const sph = (s: Shot): Sph => {
  const v = [s.eye[0] - s.target[0], s.eye[1] - s.target[1], s.eye[2] - s.target[2]];
  const r = Math.hypot(v[0], v[1], v[2]) || 1e-6;
  return { r, polar: Math.acos(clamp(v[1] / r, -1, 1)), az: Math.atan2(v[0], v[2]) };
};
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const phase = (k: number, a: number, b: number) => easeInOutCubic(clamp((k - a) / (b - a), 0, 1));

/** Камера почти в зените: обычный перелёт по прямой провернул бы кадр рывком — нужен наклон. */
export const nearZenith = (s: Shot) => sph(s).polar < 0.1;

/**
 * Наклон от вида сверху к кадру to, момент k ∈ [0, 1]. Сначала камера наклоняется (план «ложится» перед зрителем),
 * потом облетает к нужной стороне — поворот кадра идёт, когда он уже наклонён, а не вокруг центра плана.
 * Видимый размер у цели меняется плавно: длинный объектив плана переходит в обычный без скачка масштаба.
 */
export function tiltAt(from: Shot, to: Shot, k: number): Shot {
  const q = clamp(k, 0, 1);
  const a = sph(from);
  const b = sph(to);
  const e = easeInOutCubic(q);
  const r = a.r + (b.r - a.r) * e;
  const polar = a.polar + (b.polar - a.polar) * phase(q, 0, 0.65);
  const az = a.az + wrap(b.az - a.az) * phase(q, 0.3, 1);
  const target = lerp(from.target, to.target, e);
  const eye: V3 = [
    target[0] + r * Math.sin(polar) * Math.sin(az),
    target[1] + r * Math.cos(polar),
    target[2] + r * Math.sin(polar) * Math.cos(az),
  ];
  const v0 = a.r * Math.tan(rad(from.fov ?? FOV) / 2);
  const v1 = b.r * Math.tan(rad(to.fov ?? FOV) / 2);
  const vis = v0 + (v1 - v0) * e;
  return { eye, target, fov: deg(2 * Math.atan(vis / r)) };
}

/** Длительность наклона, мс: чем больше поворот и наклон, тем дольше, 1,6–2,8 с. */
export function tiltMs(from: Shot, to: Shot): number {
  const a = sph(from);
  const b = sph(to);
  return Math.round(clamp(1500 + 520 * Math.abs(wrap(b.az - a.az)) + 380 * Math.abs(b.polar - a.polar), 1600, 2800));
}

/**
 * Обратный наклон «3D → План»: от кадра from к виду сверху top, тот же путь, что у tiltAt, в обратном порядке.
 * Сначала камера облетает к южной стороне, потом поднимается в зенит; объектив к концу становится длинным, как у плана.
 */
export const untiltAt = (from: Shot, top: Shot, k: number): Shot => tiltAt(top, from, 1 - clamp(k, 0, 1));
