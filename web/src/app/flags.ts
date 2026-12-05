// Флаги регионов в переключателе стандарта. Рисуем сами, SVG по официальным пропорциям: эмодзи-флагов нет в Windows,
// а интерфейс работает офлайн. Поле 30×20 (3:2): так устроены флаги России, ЕС и Китая; флаг США (10:19) ужат до той же рамки,
// чтобы все четыре стояли в ряд одинаково. Ось y — вниз, как в SVG.
import type { Region } from "../state/prefs.ts";

export const FLAG_W = 30;
export const FLAG_H = 20;

export type Pt = [number, number];

/** Внутренний радиус правильной пятиконечной звезды: r · sin 18° / sin 54°. */
export const STAR_INNER = Math.sin(Math.PI / 10) / Math.sin((3 * Math.PI) / 10);

/** Пятиконечная звезда: 10 вершин по очереди внешняя и внутренняя, первая — в направлении angleDeg (−90 — вверх). */
export function starPoints(cx: number, cy: number, r: number, angleDeg = -90): Pt[] {
  const pts: Pt[] = [];
  for (let i = 0; i < 10; i++) {
    const a = ((angleDeg + i * 36) * Math.PI) / 180;
    const rr = i % 2 === 0 ? r : r * STAR_INNER;
    pts.push([cx + rr * Math.cos(a), cy + rr * Math.sin(a)]);
  }
  return pts;
}

const fmt = (x: number) => String(Math.round(x * 100) / 100);
export const toPoints = (pts: Pt[]): string => pts.map(([x, y]) => `${fmt(x)},${fmt(y)}`).join(" ");

/** ЕС: 12 звёзд остриём вверх по кругу радиусом в треть высоты, звезда — в 1/18 высоты (описание флага Совета Европы). */
export function euStars(): Pt[][] {
  const R = FLAG_H / 3;
  return Array.from({ length: 12 }, (_, k) => {
    const a = ((-90 + 30 * k) * Math.PI) / 180;
    return starPoints(FLAG_W / 2 + R * Math.cos(a), FLAG_H / 2 + R * Math.sin(a), FLAG_H / 18);
  });
}

/** КНР: сетка 30×20 по закону о флаге. Большая звезда в (5, 5) радиусом 3; малые радиусом 1 в (10, 2), (12, 4), (12, 7), (10, 9),
 *  каждая одним остриём к центру большой. */
export const CN_BIG: Pt = [5, 5];
export const CN_SMALL: Pt[] = [[10, 2], [12, 4], [12, 7], [10, 9]];
export function cnStars(): Pt[][] {
  return [
    starPoints(CN_BIG[0], CN_BIG[1], 3),
    ...CN_SMALL.map(([x, y]) => starPoints(x, y, 1, (Math.atan2(CN_BIG[1] - y, CN_BIG[0] - x) * 180) / Math.PI)),
  ];
}

/** США: 13 полос, крыж на 7 полос и на 0,4 ширины; 50 звёзд рядами 6 и 5 — на флажке в 21 пиксель это точки. */
export const US_STRIPE = FLAG_H / 13;
export const US_CANTON: [number, number] = [FLAG_W * 0.4, US_STRIPE * 7];
export function usStars(): Pt[] {
  const [w, h] = US_CANTON;
  const pts: Pt[] = [];
  for (let row = 0; row < 9; row++) {
    const y = (h * (row + 1)) / 10;
    const odd = row % 2 === 1;
    for (let col = 0; col < (odd ? 5 : 6); col++) pts.push([(w * (2 * col + (odd ? 2 : 1))) / 12, y]);
  }
  return pts;
}

/** Цвета флагов: официальные, от темы не зависят. */
export const FLAG_COLORS = {
  ru: { white: "#ffffff", blue: "#0039a6", red: "#d52b1e" },
  us: { red: "#b22234", white: "#ffffff", blue: "#3c3b6e" },
  eu: { blue: "#003399", yellow: "#ffcc00" },
  cn: { red: "#ee1c25", yellow: "#ffde00" },
} as const satisfies Record<Region, Record<string, string>>;
