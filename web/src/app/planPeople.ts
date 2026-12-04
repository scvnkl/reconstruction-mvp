// Люди на плане места происшествия: подпись (имя и что делает) и куда её поставить,
// чтобы она не легла на номера улик и на других людей. Модуль без React: его проверяют node --test.

import type { Figure } from "../scene/people.ts";

export const FIGURE_KIND: Record<Figure["kind"], string> = { observed: "по материалам", assumed: "предположение", stated: "со слов", version: "версия" };

/** Вторая строка подписи: что человек делает и откуда это известно. Без данных о действии — только вид знания. */
export function planCaption(f: Pick<Figure, "kind" | "doing">, versionId?: string | null): string {
  const kind = f.kind === "version" ? (versionId ? `версия ${versionId}` : "версия") : f.kind === "observed" ? "" : FIGURE_KIND[f.kind];
  // «со слов: Ким» уже говорит, откуда известно
  if (f.kind === "stated" && f.doing) return f.doing;
  return [f.doing, kind].filter(Boolean).join(" · ");
}

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface LabelSpot {
  /** Точка привязки первой строки (имя); вторая строка — ниже на lineH. */
  x: number;
  y: number;
  anchor: "start" | "middle" | "end";
  box: Box;
}

const overlap = (a: Box, b: Box) => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));

/**
 * Куда поставить подпись человека в точке (x, z): над, под, справа или слева — где меньше всего закрыто.
 * avoid — то, что закрывать нельзя (таблички с номерами улик, другие люди, уже поставленные подписи);
 * bounds — окно чертежа: подпись за краем плана тоже плохо.
 */
export function labelSpot(
  x: number,
  z: number,
  r: number,
  size: { w: number; lineH: number; lines: number },
  avoid: Box[],
  bounds: Box,
): LabelSpot {
  const { w, lineH, lines } = size;
  const h = lineH * lines;
  const gap = r + lineH * 0.35;
  const asc = lineH * 0.8; // от базовой линии первой строки до верха букв
  const options: LabelSpot[] = [
    { x, y: z - gap - h + asc, anchor: "middle", box: { x0: x - w / 2, y0: z - gap - h, x1: x + w / 2, y1: z - gap } },
    { x, y: z + gap + asc, anchor: "middle", box: { x0: x - w / 2, y0: z + gap, x1: x + w / 2, y1: z + gap + h } },
    { x: x + gap, y: z - h / 2 + asc, anchor: "start", box: { x0: x + gap, y0: z - h / 2, x1: x + gap + w, y1: z + h / 2 } },
    { x: x - gap, y: z - h / 2 + asc, anchor: "end", box: { x0: x - gap - w, y0: z - h / 2, x1: x - gap, y1: z + h / 2 } },
  ];
  let best = options[0];
  let bestScore = Infinity;
  options.forEach((o, i) => {
    const area = (o.box.x1 - o.box.x0) * (o.box.y1 - o.box.y0);
    const outside = area - overlap(o.box, bounds);
    const covered = avoid.reduce((sum, b) => sum + overlap(o.box, b), 0);
    // закрытый номер хуже, чем подпись за краем; при равенстве — порядок «над, под, справа, слева»
    const score = covered * 4 + outside * 2 + i * 1e-6 * area;
    if (score < bestScore) {
      bestScore = score;
      best = o;
    }
  });
  return best;
}

/** Ширина строки в единицах чертежа: кириллица кегля size — около 0,56 кегля на знак. */
export const textWidth = (s: string, size: number) => s.length * size * 0.56;
