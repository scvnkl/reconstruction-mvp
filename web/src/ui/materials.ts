// Материалы и метки своего дела (задание 22): подписи файла, даты и размера, проверка точки на плане.
// Всё — показ того, что посчитал сервер; проверку точки сервер делает сам, здесь — только чтобы сразу подсказать.

/** Что можно загрузить (то же, что принимает сервер, backend/materials.py). */
export const ACCEPT = [
  ".jpg", ".jpeg", ".png", ".gif", ".webp", ".heic", ".heif",
  ".mp4", ".m4v", ".mov", ".webm",
  ".pdf", ".docx", ".doc", ".odt", ".rtf", ".txt", ".md",
  ".csv", ".xlsx", ".xls",
  ".m4a", ".mp3", ".wav", ".ogg",
].join(",");

/** 2 400 000 → «2,3 МБ». */
export function fmtBytes(n: number): string {
  if (n < 1024) return `${n} Б`;
  const units = ["КБ", "МБ", "ГБ"];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${(v >= 10 ? Math.round(v).toString() : v.toFixed(1)).replace(".", ",")} ${units[i]}`;
}

/**
 * Дата из файла как есть, без пересчёта поясов: «2026-12-04T21:37:05+03:00» → «04.12.2026, 21:37:05, UTC+3».
 * Без пояса — так и сказано: камера пишет местное время без смещения. Непохожая строка возвращается как есть.
 */
export function fmtWhen(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?(Z|[+-]\d{2}:\d{2})?$/.exec(iso);
  if (!m) return iso;
  const [, y, mo, d, h, mi, s, zone] = m;
  const time = `${h}:${mi}${s ? `:${s}` : ""}`;
  let tz = "время камеры без пояса";
  if (zone === "Z") tz = "UTC";
  else if (zone) {
    const [hh, mm] = zone.slice(1).split(":");
    tz = `UTC${zone[0] === "-" ? "−" : "+"}${Number(hh)}${mm !== "00" ? `:${mm}` : ""}`;
  }
  return `${d}.${mo}.${y}, ${time}, ${tz}`;
}

/** Миллиметры плана → «1,21 м» для подписи точки. */
export const metres = (mm: number) => `${(mm / 1000).toFixed(2).replace(".", ",")} м`;

/** Точка внутри многоугольника пола или на его стене (до edgeMm): так же проверяет сервер. */
export function insideFloor(poly: [number, number][], x: number, z: number, edgeMm = 5): boolean {
  let hit = false;
  for (let i = 0; i < poly.length; i++) {
    const [px, pz] = poly[i];
    const [qx, qz] = poly[(i + 1) % poly.length];
    if (pz > z !== qz > z && x < px + ((z - pz) * (qx - px)) / (qz - pz)) hit = !hit;
  }
  if (hit) return true;
  for (let i = 0; i < poly.length; i++) {
    const [ax, az] = poly[i];
    const [bx, bz] = poly[(i + 1) % poly.length];
    const tx = bx - ax;
    const tz = bz - az;
    const k = Math.max(0, Math.min(1, ((x - ax) * tx + (z - az) * tz) / Math.max(tx * tx + tz * tz, 1e-9)));
    if (Math.hypot(x - ax - tx * k, z - az - tz * k) <= edgeMm) return true;
  }
  return false;
}
