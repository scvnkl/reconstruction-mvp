// Единицы сцены. Данные дела — в миллиметрах, Three.js — в метрах (1 единица = 1 м).
// Перевод мм → м делается только здесь: весь мир дела рисуется внутри <group scale={MM}>,
// а камера получает координаты через toM.

export type Vec3 = [number, number, number];

/** Масштаб группы мира: миллиметры дела → метры Three.js. */
export const MM = 0.001;

export const toM = (v: readonly number[]): Vec3 => [v[0] * MM, v[1] * MM, v[2] * MM];

export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: readonly number[], b: readonly number[]): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a: readonly number[], k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
export const dot = (a: readonly number[], b: readonly number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const norm = (a: readonly number[]) => Math.sqrt(dot(a, a));
export const mid = (a: readonly number[], b: readonly number[]): Vec3 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];

/** «1,13» — десятичная запятая для подписей. */
export const ru = (x: number, digits = 2) => x.toFixed(digits).replace(".", ",");

/** Секунды от начала сцены → «ЧЧ:ММ» по startClock дела. Сцена может переходить через полночь. */
export function clockAt(startClock: string, t: number): string {
  const [h, m, s = "0"] = startClock.split(":");
  const total = (((Number(h) * 3600 + Number(m) * 60 + Number(s) + t) % 86400) + 86400) % 86400;
  const hh = Math.floor(total / 3600);
  const mm = Math.floor((total % 3600) / 60);
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}
