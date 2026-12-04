// Геометрия на плане (мм, x вправо, z вниз): повёрнутая мебель и контур пола не прямоугольной комнаты.
// Мебель из скана может стоять под углом (yawDeg, как rotation.y в three.js), комната — быть Г-образной (floorMm).
// Навигация, план и сцена берут это отсюда, чтобы считать одинаково.
import type { Case, Furniture } from "../types/generated";

export type P2 = [number, number];

const rad = (f: Pick<Furniture, "yawDeg">) => ((f.yawDeg ?? 0) * Math.PI) / 180;

/** Центр ящика на плане. */
export const centre2 = (f: Furniture): P2 => [(f.minMm[0] + f.maxMm[0]) / 2, (f.minMm[2] + f.maxMm[2]) / 2];

/** Точка внутри ящика (с запасом pad) с учётом поворота. */
export function insideBox(f: Furniture, x: number, z: number, pad = 0): boolean {
  const [cx, cz] = centre2(f);
  const a = rad(f);
  const dx = x - cx;
  const dz = z - cz;
  // мир → локальные оси ящика: поворот на −yaw
  const lx = Math.cos(a) * dx - Math.sin(a) * dz;
  const lz = Math.sin(a) * dx + Math.cos(a) * dz;
  return Math.abs(lx) <= (f.maxMm[0] - f.minMm[0]) / 2 + pad && Math.abs(lz) <= (f.maxMm[2] - f.minMm[2]) / 2 + pad;
}

/** Углы ящика на плане по порядку обхода. */
export function corners(f: Furniture): P2[] {
  const [cx, cz] = centre2(f);
  const hw = (f.maxMm[0] - f.minMm[0]) / 2;
  const hd = (f.maxMm[2] - f.minMm[2]) / 2;
  const a = rad(f);
  const c = Math.cos(a);
  const s = Math.sin(a);
  // локальные оси → мир: x' = c·x + s·z, z' = −s·x + c·z
  return ([[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]] as P2[]).map(([x, z]) => [cx + c * x + s * z, cz - s * x + c * z]);
}

/** Поворот для SVG-плана (ось z вниз): rotate(−yaw) вокруг центра; пусто, если ящик ровный. */
export function svgTurn(f: Furniture): string | undefined {
  if (!f.yawDeg) return undefined;
  const [cx, cz] = centre2(f);
  return `rotate(${-f.yawDeg} ${cx} ${cz})`;
}

/** Контур пола: floorMm или прямоугольник комнаты. */
export function floorPolygon(c: Pick<Case, "roomMm" | "floorMm">): P2[] {
  if (c.floorMm && c.floorMm.length >= 3) return c.floorMm.map((p) => [p[0], p[1]] as P2);
  const { width: w, depth: d } = c.roomMm;
  return [[0, 0], [w, 0], [w, d], [0, d]];
}

/** Стены по контуру пола: пары соседних углов. */
export const wallSegments = (poly: P2[]): [P2, P2][] => poly.map((p, i) => [p, poly[(i + 1) % poly.length]]);

function segDist(x: number, z: number, a: P2, b: P2): number {
  const tx = b[0] - a[0];
  const tz = b[1] - a[1];
  const k = Math.max(0, Math.min(1, ((x - a[0]) * tx + (z - a[1]) * tz) / (tx * tx + tz * tz || 1)));
  return Math.hypot(x - (a[0] + tx * k), z - (a[1] + tz * k));
}

/** Точка на полу и не ближе pad к стенам. */
export function onFloor(poly: P2[], x: number, z: number, pad = 0): boolean {
  let hit = false;
  for (const [p, q] of wallSegments(poly)) {
    if (p[1] > z !== q[1] > z && x < p[0] + ((z - p[1]) * (q[0] - p[0])) / (q[1] - p[1])) hit = !hit;
  }
  if (!hit) return false;
  return pad <= 0 || wallSegments(poly).every(([p, q]) => segDist(x, z, p, q) >= pad);
}

/** Отрезки прямой x = const (или z = const при alongZ = false) внутри контура: для сетки пола. */
export function insideSpans(poly: P2[], at: number, alongZ: boolean): [number, number][] {
  const hits: number[] = [];
  for (const [p, q] of wallSegments(poly)) {
    const [a0, a1, b0, b1] = alongZ ? [p[0], q[0], p[1], q[1]] : [p[1], q[1], p[0], q[0]];
    if (a0 > at !== a1 > at) hits.push(b0 + ((at - a0) * (b1 - b0)) / (a1 - a0));
  }
  hits.sort((a, b) => a - b);
  const out: [number, number][] = [];
  for (let i = 0; i + 1 < hits.length; i += 2) out.push([hits[i], hits[i + 1]]);
  return out;
}
