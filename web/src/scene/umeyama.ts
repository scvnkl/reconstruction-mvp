// Совмещение скана с координатами дела по контрольным точкам: преобразование подобия
// room = s · R · scan + t (масштаб, поворот, сдвиг) по методу наименьших квадратов (Умеяма, 1991).
// Поворот ищется через кватернион (Хорн, 1987): это то же решение Умеямы, но устойчиво и для трёх точек
// (они всегда лежат в одной плоскости) и никогда не даёт отражения. Масштаб — по формуле Умеямы.

import { type Vec3, dot, norm, sub } from "./units.ts";

export interface Similarity {
  scale: number;
  /** Матрица поворота 3×3 по строкам. */
  rotation: number[][];
  translation: Vec3;
  /** Кватернион поворота [x, y, z, w] для Three.js. */
  quaternion: [number, number, number, number];
}

export interface Alignment extends Similarity {
  /** Ошибка по каждой точке после совмещения, мм. */
  residualsMm: { id: string; errorMm: number }[];
  rmsMm: number;
  maxMm: number;
}

export interface PointPair {
  id: string;
  roomMm: number[];
  scan: number[];
}

/** Собственные векторы симметричной матрицы методом Якоби. Возвращает значения и векторы-столбцы. */
export function jacobiEigen(input: number[][]): { values: number[]; vectors: number[][] } {
  const n = input.length;
  const a = input.map((row) => [...row]);
  const v: number[][] = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)));
  for (let sweep = 0; sweep < 100; sweep++) {
    let off = 0;
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) off += a[p][q] ** 2;
    if (off < 1e-22) break;
    for (let p = 0; p < n; p++) {
      for (let q = p + 1; q < n; q++) {
        if (Math.abs(a[p][q]) < 1e-300) continue;
        const theta = (a[q][q] - a[p][p]) / (2 * a[p][q]);
        const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        for (let k = 0; k < n; k++) {
          const akp = a[k][p];
          const akq = a[k][q];
          a[k][p] = c * akp - s * akq;
          a[k][q] = s * akp + c * akq;
        }
        for (let k = 0; k < n; k++) {
          const apk = a[p][k];
          const aqk = a[q][k];
          a[p][k] = c * apk - s * aqk;
          a[q][k] = s * apk + c * aqk;
        }
        for (let k = 0; k < n; k++) {
          const vkp = v[k][p];
          const vkq = v[k][q];
          v[k][p] = c * vkp - s * vkq;
          v[k][q] = s * vkp + c * vkq;
        }
      }
    }
  }
  return { values: a.map((row, i) => row[i]), vectors: v };
}

function quatToMatrix([x, y, z, w]: [number, number, number, number]): number[][] {
  return [
    [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
    [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
    [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
  ];
}

export const applySimilarity = (tr: Similarity, p: readonly number[]): Vec3 => {
  const r = tr.rotation;
  return [0, 1, 2].map((i) => tr.scale * (r[i][0] * p[0] + r[i][1] * p[1] + r[i][2] * p[2]) + tr.translation[i]) as Vec3;
};

/** Преобразование скан → дело по парам точек. Нужно не меньше трёх точек не на одной прямой. */
export function align(pairs: PointPair[]): Alignment {
  if (pairs.length < 3) throw new Error("для совмещения нужно не меньше трёх контрольных точек");
  const n = pairs.length;
  const mean = (pts: number[][]) => [0, 1, 2].map((i) => pts.reduce((s, p) => s + p[i], 0) / n) as Vec3;
  const ca = mean(pairs.map((p) => p.scan));
  const cb = mean(pairs.map((p) => p.roomMm));
  const A = pairs.map((p) => sub(p.scan, ca));
  const B = pairs.map((p) => sub(p.roomMm, cb));
  const varA = A.reduce((s, a) => s + dot(a, a), 0) / n;
  if (varA < 1e-12) throw new Error("контрольные точки скана совпадают");

  // Кросс-ковариация M[i][j] = Σ a_i b_j и симметричная матрица Хорна 4×4
  const M = [0, 1, 2].map((i) => [0, 1, 2].map((j) => A.reduce((s, a, k) => s + a[i] * B[k][j], 0)));
  const [[Sxx, Sxy, Sxz], [Syx, Syy, Syz], [Szx, Szy, Szz]] = M;
  const N = [
    [Sxx + Syy + Szz, Syz - Szy, Szx - Sxz, Sxy - Syx],
    [Syz - Szy, Sxx - Syy - Szz, Sxy + Syx, Szx + Sxz],
    [Szx - Sxz, Sxy + Syx, -Sxx + Syy - Szz, Syz + Szy],
    [Sxy - Syx, Szx + Sxz, Syz + Szy, -Sxx - Syy + Szz],
  ];
  const { values, vectors } = jacobiEigen(N);
  const best = values.indexOf(Math.max(...values));
  const [w, x, y, z] = [0, 1, 2, 3].map((i) => vectors[i][best]);
  const qn = Math.hypot(w, x, y, z);
  const quaternion: [number, number, number, number] = [x / qn, y / qn, z / qn, w / qn];
  const rotation = quatToMatrix(quaternion);

  // Масштаб по Умеяме: s = Σ b·(R a) / Σ |a|²
  const rot = (p: number[]) => [0, 1, 2].map((i) => rotation[i][0] * p[0] + rotation[i][1] * p[1] + rotation[i][2] * p[2]);
  const s = A.reduce((acc, a, k) => acc + dot(B[k], rot(a)), 0) / (varA * n);
  if (!(s > 0)) throw new Error("не удалось определить масштаб: проверьте порядок контрольных точек");
  const ra = rot(ca);
  const translation: Vec3 = [cb[0] - s * ra[0], cb[1] - s * ra[1], cb[2] - s * ra[2]];

  const tr: Similarity = { scale: s, rotation, translation, quaternion };
  const residualsMm = pairs.map((p) => ({ id: p.id, errorMm: norm(sub(applySimilarity(tr, p.scan), p.roomMm)) }));
  const rmsMm = Math.sqrt(residualsMm.reduce((acc, r) => acc + r.errorMm ** 2, 0) / n);
  return { ...tr, residualsMm, rmsMm, maxMm: Math.max(...residualsMm.map((r) => r.errorMm)) };
}

/** Цель из docs/scene-and-visual.md: остаточная ошибка не больше 20 мм. */
export const ALIGN_TARGET_MM = 20;
