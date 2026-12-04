// Подписи людей в 3D не ложатся на номера улик и друг на друга — как на плане (app/planPeople.ts, labelSpot).
// Чистая функция над прямоугольниками экрана: сцена меряет подписи и метки (SceneView, PersonLabels) и сдвигает подписи.

/** Прямоугольник на экране, px. */
export interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface Shift {
  dx: number;
  dy: number;
}

const overlap = (a: Rect, b: Rect) =>
  Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
const moved = (r: Rect, s: Shift): Rect => ({ x0: r.x0 + s.dx, y0: r.y0 + s.dy, x1: r.x1 + s.dx, y1: r.y1 + s.dy });

/**
 * Куда сдвинуть каждую подпись (base — где она стоит без сдвига: над головой, по центру).
 * Варианты: на месте, выше, сбоку от головы, наискосок и дальше вбок. Берётся тот, где меньше закрыто номеров улик
 * (avoid) и уже поставленных подписей; подпись за краем поля (bounds) тоже хуже, а дальняя от человека — немного хуже
 * ближней, чтобы подпись не улетала ради пары пикселей. Подписи ставятся снизу вверх, при равной высоте — слева
 * направо: результат не зависит от порядка во входе.
 */
export function placeLabels(base: Rect[], avoid: Rect[], bounds: Rect, gap = 6): Shift[] {
  const order = base.map((_, i) => i).sort((a, b) => base[b].y1 - base[a].y1 || base[a].x0 - base[b].x0 || a - b);
  const placed: Rect[] = [];
  const out: Shift[] = base.map(() => ({ dx: 0, dy: 0 }));
  for (const i of order) {
    const r = base[i];
    const w = r.x1 - r.x0;
    const h = r.y1 - r.y0;
    // голова — под серединой нижнего края подписи; сбоку подпись встаёт на уровень головы
    const side = h / 2 + gap;
    const near = w / 2 + gap * 2;
    const far = w + gap * 3;
    const up = h + gap;
    const options: Shift[] = [
      { dx: 0, dy: 0 },
      { dx: 0, dy: -up },
      { dx: near, dy: side },
      { dx: -near, dy: side },
      { dx: near, dy: -up / 2 },
      { dx: -near, dy: -up / 2 },
      { dx: 0, dy: -2 * up },
      { dx: far, dy: side },
      { dx: -far, dy: side },
      { dx: near, dy: -1.5 * up },
      { dx: -near, dy: -1.5 * up },
      { dx: 0, dy: -3 * up },
    ];
    const area = w * h;
    let best = options[0];
    let bestScore = Infinity;
    options.forEach((o, k) => {
      const b = moved(r, o);
      const covered = avoid.reduce((s, a) => s + overlap(b, a), 0) + placed.reduce((s, a) => s + overlap(b, a), 0);
      const outside = area - overlap(b, bounds);
      // закрытый номер хуже, чем подпись у края; дальше от головы — чуть хуже; при равенстве — порядок вариантов
      const score = covered * 12 + outside * 2 + Math.hypot(o.dx, o.dy) * h * 0.1 + k * 1e-6 * area;
      if (score < bestScore) {
        bestScore = score;
        best = o;
      }
    });
    out[i] = best;
    placed.push(moved(r, best));
  }
  return out;
}

/** Сколько площади подписей закрыто номерами и другими подписями — для проверок. */
export function coveredArea(labels: Rect[], avoid: Rect[]): number {
  let s = 0;
  labels.forEach((r, i) => {
    s += avoid.reduce((t, a) => t + overlap(r, a), 0);
    for (let j = i + 1; j < labels.length; j++) s += overlap(r, labels[j]);
  });
  return s;
}

export const shifted = moved;
