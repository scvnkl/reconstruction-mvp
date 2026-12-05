// На чём стоит метка улики — от этого зависит вид таблички: на полу и на ровном верху мебели — треугольник (домик),
// на стене и на боку мебели — наклейка. Те же правила на сервере (backend/evidence.py): отчёт и сцена называют
// одну и ту же табличку одинаково. Проверка — evidenceSupport.test.ts и tests/test_regions.py на показательных делах.
import type { Case } from "../types/generated";
import { centre2, floorPolygon, insideBox, wallSegments, type P2 } from "./footprint.ts";
import type { Vec3 } from "./units.ts";

export type Support = "floor" | "surface" | "wall" | "side" | "air";

export const FLOOR_MM = 60;
export const SURFACE_MM = 60;
export const WALL_MM = 60;
export const SIDE_MM = 30;

export interface MarkerPlace {
  support: Support;
  /** Мебель, на которой или на боку которой метка. */
  furnitureId: string | null;
  /** Высота, на которой стоит домик: пол или верх мебели, мм. */
  baseMm: number;
  /** Наклейка: нормаль поверхности на плане [x, z] — куда смотрит лицевая сторона. */
  normal: P2 | null;
}

function segment(x: number, z: number, a: P2, b: P2): { d: number; k: number } {
  const tx = b[0] - a[0];
  const tz = b[1] - a[1];
  const k = Math.max(0, Math.min(1, ((x - a[0]) * tx + (z - a[1]) * tz) / (tx * tx + tz * tz || 1)));
  return { d: Math.hypot(x - (a[0] + tx * k), z - (a[1] + tz * k)), k };
}

/** Ближайшая стена: расстояние и нормаль внутрь комнаты. */
export function nearestWall(c: Case, x: number, z: number): { d: number; normal: P2 } {
  const poly = floorPolygon(c);
  let best = { d: Infinity, normal: [0, 1] as P2 };
  // центр контура: по нему выбираем, какая сторона стены — внутрь
  const cx = poly.reduce((s, p) => s + p[0], 0) / poly.length;
  const cz = poly.reduce((s, p) => s + p[1], 0) / poly.length;
  for (const [a, b] of wallSegments(poly)) {
    const { d } = segment(x, z, a, b);
    if (d >= best.d) continue;
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    let n: P2 = [-(b[1] - a[1]) / L, (b[0] - a[0]) / L];
    const mx = (a[0] + b[0]) / 2;
    const mz = (a[1] + b[1]) / 2;
    if ((cx - mx) * n[0] + (cz - mz) * n[1] < 0) n = [-n[0], -n[1]];
    best = { d, normal: n };
  }
  return best;
}

export function markerPlace(c: Case, p: Vec3): MarkerPlace {
  const [x, y, z] = p;
  if (y <= FLOOR_MM) return { support: "floor", furnitureId: null, baseMm: 0, normal: null };
  let top: { y: number; id: string } | null = null;
  for (const f of c.furniture) {
    if (f.model === "door" || f.model === "window") continue;
    if (insideBox(f, x, z) && Math.abs(y - f.maxMm[1]) <= SURFACE_MM && (!top || f.maxMm[1] > top.y)) top = { y: f.maxMm[1], id: f.id };
  }
  if (top) return { support: "surface", furnitureId: top.id, baseMm: top.y, normal: null };
  const wall = nearestWall(c, x, z);
  if (wall.d <= WALL_MM) return { support: "wall", furnitureId: null, baseMm: 0, normal: wall.normal };
  for (const f of c.furniture) {
    if (y < f.minMm[1] - SIDE_MM || y > f.maxMm[1] + SIDE_MM) continue;
    if (!insideBox(f, x, z, SIDE_MM) || insideBox(f, x, z, -SIDE_MM)) continue;
    // грань ящика, к которой точка ближе: нормаль наружу в осях ящика, повёрнутая на yaw
    const [cx, cz] = centre2(f);
    const a = ((f.yawDeg ?? 0) * Math.PI) / 180;
    const dx = x - cx;
    const dz = z - cz;
    const lx = Math.cos(a) * dx - Math.sin(a) * dz;
    const lz = Math.sin(a) * dx + Math.cos(a) * dz;
    const hw = (f.maxMm[0] - f.minMm[0]) / 2;
    const hd = (f.maxMm[2] - f.minMm[2]) / 2;
    const local: P2 = hw - Math.abs(lx) < hd - Math.abs(lz) ? [Math.sign(lx) || 1, 0] : [0, Math.sign(lz) || 1];
    const n: P2 = [Math.cos(a) * local[0] + Math.sin(a) * local[1], -Math.sin(a) * local[0] + Math.cos(a) * local[1]];
    return { support: "side", furnitureId: f.id, baseMm: 0, normal: n };
  }
  return { support: "air", furnitureId: null, baseMm: 0, normal: null };
}

/** Вид таблички: домик или наклейка. */
export const markerShape = (s: Support): "tent" | "sticker" => (s === "wall" || s === "side" ? "sticker" : "tent");
