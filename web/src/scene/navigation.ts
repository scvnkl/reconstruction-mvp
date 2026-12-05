// Где человек может стоять и как дойти из зоны в зону: сетка пола 100 мм по мебели дела.
// Ступени и площадки — пол на своей высоте, остальная мебель — препятствие. Шагнуть можно не выше 220 мм,
// поэтому с площадки на пол — только по лестнице. Только данные дела: другая мебель — другие пути без правки кода.

import type { Case, Furniture } from "../types/generated";
import { floorPolygon, insideBox, onFloor } from "./footprint.ts";
import type { Vec3 } from "./units.ts";

export const CELL_MM = 100;
/** Радиус человека: столько оставляем до мебели и стен. */
export const BODY_MM = 200;
/** Самый высокий шаг (ступень 150 мм проходит, площадка 1,5 м — нет). */
export const STEP_UP_MM = 220;

/** Предметы на полу, которые занимают место, и их радиус, мм. */
const ITEM_RADIUS: Record<string, number> = { box: 260, briefcase: 230, bag: 200 };

/** Мебель, по которой ходят. */
const WALKABLE = new Set(["step", "landing"]);
/** Мебель, которая не мешает идти: дверь в стене, окно над подоконником. */
const PASSABLE = new Set(["door", "window"]);

export interface NavGrid {
  nx: number;
  nz: number;
  /** Высота пола в центре клетки, мм. */
  height: Float32Array;
  /** 1 — клетка занята мебелью или стеной. */
  blocked: Uint8Array;
  /** Кэш путей между клетками. */
  cache: Map<string, Vec3[] | null>;
}

// мебель из скана может стоять под углом — проверка в осях ящика
const inside = (f: Furniture, x: number, z: number, pad = 0) => insideBox(f, x, z, pad);

/** Высота пола в точке: верх ступени или площадки под ней, иначе 0. */
export function floorAt(c: Case, x: number, z: number): number {
  let h = 0;
  for (const f of c.furniture) if (f.model && WALKABLE.has(f.model) && inside(f, x, z)) h = Math.max(h, f.maxMm[1]);
  return h;
}

export function buildNav(c: Case): NavGrid {
  const { width: w, depth: d } = c.roomMm;
  const nx = Math.max(1, Math.ceil(w / CELL_MM));
  const nz = Math.max(1, Math.ceil(d / CELL_MM));
  const height = new Float32Array(nx * nz);
  const blocked = new Uint8Array(nx * nz);
  const obstacles = c.furniture.filter((f) => !(f.model && (WALKABLE.has(f.model) || PASSABLE.has(f.model))));
  // крупные предметы на полу (коробка, портфель) тоже мешают; кружка на мойке и очки — нет
  const items = c.objects.filter((o) => o.pointMm && o.model && ITEM_RADIUS[o.model]);
  // контур пола: у Г-образной комнаты из скана часть прямоугольника — не пол
  const poly = c.floorMm ? floorPolygon(c) : null;
  for (let iz = 0; iz < nz; iz++) {
    for (let ix = 0; ix < nx; ix++) {
      const x = (ix + 0.5) * CELL_MM;
      const z = (iz + 0.5) * CELL_MM;
      const i = iz * nx + ix;
      const h = floorAt(c, x, z);
      height[i] = h;
      const nearWall = poly ? !onFloor(poly, x, z, BODY_MM) : x < BODY_MM || z < BODY_MM || x > w - BODY_MM || z > d - BODY_MM;
      // Препятствие — то, что стоит на уровне тела человека над этим полом (полка над головой не мешает).
      const hit = obstacles.some((f) => inside(f, x, z, BODY_MM) && f.minMm[1] < h + 1500 && f.maxMm[1] > h + 50);
      const item = items.some((o) => {
        const p = o.pointMm as number[];
        return Math.abs(p[1] - h) < 300 && Math.hypot(p[0] - x, p[2] - z) < ITEM_RADIUS[o.model as string] + BODY_MM / 2;
      });
      blocked[i] = nearWall || hit || item ? 1 : 0;
    }
  }
  return { nx, nz, height, blocked, cache: new Map() };
}

const cellOf = (g: NavGrid, x: number, z: number): [number, number] => [
  Math.min(g.nx - 1, Math.max(0, Math.floor(x / CELL_MM))),
  Math.min(g.nz - 1, Math.max(0, Math.floor(z / CELL_MM))),
];
const centerOf = (g: NavGrid, ix: number, iz: number): Vec3 => [
  (ix + 0.5) * CELL_MM,
  g.height[iz * g.nx + ix],
  (iz + 0.5) * CELL_MM,
];

/** Высота пола под точкой с плавным переходом по ступеням (для походки по лестнице). */
export function heightAt(g: NavGrid, x: number, z: number): number {
  const fx = Math.min(g.nx - 1, Math.max(0, x / CELL_MM - 0.5));
  const fz = Math.min(g.nz - 1, Math.max(0, z / CELL_MM - 0.5));
  const x0 = Math.floor(fx);
  const z0 = Math.floor(fz);
  const x1 = Math.min(g.nx - 1, x0 + 1);
  const z1 = Math.min(g.nz - 1, z0 + 1);
  const h = (ix: number, iz: number) => g.height[iz * g.nx + ix];
  const tx = fx - x0;
  const tz = fz - z0;
  const a = h(x0, z0) * (1 - tx) + h(x1, z0) * tx;
  const b = h(x0, z1) * (1 - tx) + h(x1, z1) * tx;
  return a * (1 - tz) + b * tz;
}

export function isFree(g: NavGrid, x: number, z: number): boolean {
  if (x < 0 || z < 0 || x >= g.nx * CELL_MM || z >= g.nz * CELL_MM) return false;
  const [ix, iz] = cellOf(g, x, z);
  return !g.blocked[iz * g.nx + ix];
}

/** Ближайшая свободная клетка к точке (поиск по кольцам). preferHeight — ищем сначала на этом уровне пола. */
export function snapFree(g: NavGrid, p: readonly number[], preferHeight?: number): Vec3 {
  const [cx, cz] = cellOf(g, p[0], p[2]);
  const ok = (ix: number, iz: number, strict: boolean) => {
    if (ix < 0 || iz < 0 || ix >= g.nx || iz >= g.nz) return false;
    const i = iz * g.nx + ix;
    if (g.blocked[i]) return false;
    return !strict || preferHeight === undefined || Math.abs(g.height[i] - preferHeight) < 1;
  };
  for (const strict of [true, false]) {
    for (let r = 0; r < Math.max(g.nx, g.nz); r++) {
      let best: [number, number] | null = null;
      let bestD = Infinity;
      for (let iz = cz - r; iz <= cz + r; iz++) {
        for (let ix = cx - r; ix <= cx + r; ix++) {
          if (Math.max(Math.abs(ix - cx), Math.abs(iz - cz)) !== r || !ok(ix, iz, strict)) continue;
          const dd = (ix - cx) ** 2 + (iz - cz) ** 2;
          if (dd < bestD) [best, bestD] = [[ix, iz], dd];
        }
      }
      if (best) {
        // в своей клетке остаёмся в исходной точке, а не прыгаем в центр клетки
        if (r === 0) return [p[0], g.height[cz * g.nx + cx], p[2]];
        return centerOf(g, best[0], best[1]);
      }
    }
  }
  return [p[0], 0, p[2]];
}

/** Можно ли пройти по прямой: все точки свободны, перепад между соседними точками не выше шага. */
function lineClear(g: NavGrid, a: Vec3, b: Vec3): boolean {
  const n = Math.ceil(Math.hypot(b[0] - a[0], b[2] - a[2]) / (CELL_MM / 2));
  let prev = heightAt(g, a[0], a[2]);
  for (let i = 1; i <= n; i++) {
    const x = a[0] + ((b[0] - a[0]) * i) / n;
    const z = a[2] + ((b[2] - a[2]) * i) / n;
    if (!isFree(g, x, z)) return false;
    const [ix, iz] = cellOf(g, x, z);
    const h = g.height[iz * g.nx + ix];
    if (Math.abs(h - prev) > STEP_UP_MM) return false;
    prev = h;
  }
  return true;
}

/** Путь по полу из a в b (A* по 8 соседям + спрямление). null — дойти нельзя. */
export function findPath(g: NavGrid, from: readonly number[], to: readonly number[]): Vec3[] | null {
  const a = snapFree(g, from, from[1]);
  const b = snapFree(g, to, to[1]);
  const key = `${a.map(Math.round).join(",")}>${b.map(Math.round).join(",")}`;
  if (g.cache.has(key)) return g.cache.get(key) ?? null;
  const [sx, sz] = cellOf(g, a[0], a[2]);
  const [tx, tz] = cellOf(g, b[0], b[2]);
  const start = sz * g.nx + sx;
  const goal = tz * g.nx + tx;
  const n = g.nx * g.nz;
  const cost = new Float32Array(n).fill(Infinity);
  const prev = new Int32Array(n).fill(-1);
  const closed = new Uint8Array(n);
  const open: number[] = [start];
  cost[start] = 0;
  const hfun = (i: number) => Math.hypot((i % g.nx) - tx, Math.floor(i / g.nx) - tz);
  const passable = (i: number) => !g.blocked[i] || i === start || i === goal;
  let found = start === goal;
  while (open.length && !found) {
    // открытый список маленький (сетка — тысячи клеток): линейный поиск минимума проще кучи
    let bi = 0;
    for (let k = 1; k < open.length; k++) if (cost[open[k]] + hfun(open[k]) < cost[open[bi]] + hfun(open[bi])) bi = k;
    const cur = open.splice(bi, 1)[0];
    if (cur === goal) {
      found = true;
      break;
    }
    closed[cur] = 1;
    const cx = cur % g.nx;
    const cz = Math.floor(cur / g.nx);
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dz) continue;
        const ix = cx + dx;
        const iz = cz + dz;
        if (ix < 0 || iz < 0 || ix >= g.nx || iz >= g.nz) continue;
        const ni = iz * g.nx + ix;
        if (closed[ni] || !passable(ni)) continue;
        if (Math.abs(g.height[ni] - g.height[cur]) > STEP_UP_MM) continue;
        // по диагонали — только если не срезаем угол мебели
        if (dx && dz && (!passable(cz * g.nx + ix) || !passable(iz * g.nx + cx))) continue;
        const c2 = cost[cur] + (dx && dz ? Math.SQRT2 : 1);
        if (c2 < cost[ni]) {
          cost[ni] = c2;
          prev[ni] = cur;
          if (!open.includes(ni)) open.push(ni);
        }
      }
    }
  }
  if (!found) {
    g.cache.set(key, null);
    return null;
  }
  const cells: Vec3[] = [];
  for (let i = goal; i !== -1 && i !== start; i = prev[i]) cells.push(centerOf(g, i % g.nx, Math.floor(i / g.nx)));
  cells.reverse();
  const raw: Vec3[] = [a, ...cells.slice(0, -1), b];
  // спрямление: из каждой точки — к самой дальней, видимой по прямой
  const path: Vec3[] = [raw[0]];
  let i = 0;
  while (i < raw.length - 1) {
    let j = raw.length - 1;
    while (j > i + 1 && !lineClear(g, raw[i], raw[j])) j--;
    path.push(raw[j]);
    i = j;
  }
  g.cache.set(key, path);
  return path;
}

export const pathLength = (p: Vec3[]) =>
  p.slice(1).reduce((s, q, i) => s + Math.hypot(q[0] - p[i][0], q[2] - p[i][2]), 0);

/** Точка на пути через долю длины k ∈ [0, 1] и направление движения там (угол вокруг вертикали). Направление —
 * по хорде между точками за TURN_MM до и после: на углах пути человек поворачивает по дуге, а не мгновенно. */
export function along(g: NavGrid, p: Vec3[], k: number): { positionMm: Vec3; heading: number; distMm: number } {
  const total = pathLength(p);
  const at = pointAt(g, p, k);
  if (total < 1) return at;
  const d = Math.min(1, Math.max(0, k)) * total;
  const a = pointAt(g, p, Math.max(0, d - TURN_MM) / total).positionMm;
  const b = pointAt(g, p, Math.min(total, d + TURN_MM) / total).positionMm;
  const chord = Math.hypot(b[0] - a[0], b[2] - a[2]);
  return chord > 1 ? { ...at, heading: Math.atan2(b[0] - a[0], b[2] - a[2]) } : at;
}

/** Полуширина поворота на углу пути, мм. */
const TURN_MM = 250;

function pointAt(g: NavGrid, p: Vec3[], k: number): { positionMm: Vec3; heading: number; distMm: number } {
  const total = pathLength(p);
  let left = Math.min(1, Math.max(0, k)) * total;
  const dist = left;
  for (let i = 1; i < p.length; i++) {
    const a = p[i - 1];
    const b = p[i];
    const seg = Math.hypot(b[0] - a[0], b[2] - a[2]);
    if (left <= seg || i === p.length - 1) {
      const f = seg ? Math.min(1, left / seg) : 0;
      const x = a[0] + (b[0] - a[0]) * f;
      const z = a[2] + (b[2] - a[2]) * f;
      return { positionMm: [x, heightAt(g, x, z), z], heading: Math.atan2(b[0] - a[0], b[2] - a[2]), distMm: dist };
    }
    left -= seg;
  }
  const last = p[p.length - 1];
  const prev = p[p.length - 2] ?? last;
  return { positionMm: [last[0], heightAt(g, last[0], last[2]), last[2]], heading: Math.atan2(last[0] - prev[0], last[2] - prev[2]), distMm: dist };
}
