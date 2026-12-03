// Процедурные текстуры: пол (паркет, плитка, бетон, линолеум) и следы крови (капля с хвостом, лужа).
// Рисуются на canvas при первом обращении — без файлов и сети, одинаково при каждом открытии (свой генератор чисел).
import * as THREE from "three";

export type FloorKind = "parquet" | "tile" | "concrete" | "linoleum";

/** Сколько миллиметров пола занимает одна текстура (для repeat). */
export const FLOOR_TILE_MM: Record<FloorKind, number> = { parquet: 1200, tile: 1200, concrete: 2000, linoleum: 2000 };

function rng(seed: number) {
  let h = seed >>> 0;
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
}

const cache = new Map<string, THREE.Texture>();

function canvasTexture(key: string, w: number, h: number, draw: (g: CanvasRenderingContext2D, r: () => number) => void, repeat = true) {
  const hit = cache.get(key);
  if (hit) return hit;
  const cv = document.createElement("canvas");
  cv.width = w;
  cv.height = h;
  const g = cv.getContext("2d")!;
  draw(g, rng(key.length * 7919 + key.charCodeAt(0)));
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  if (repeat) tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  cache.set(key, tex);
  return tex;
}

const shade = (hex: string, k: number) => {
  const n = parseInt(hex.slice(1), 16);
  const c = (v: number) => Math.max(0, Math.min(255, Math.round(v * k)));
  return `rgb(${c(n >> 16)},${c((n >> 8) & 255)},${c(n & 255)})`;
};

/** Мелкий шум по всей текстуре: точки светлее и темнее основы. */
function speckle(g: CanvasRenderingContext2D, r: () => number, n: number, size: number, alpha: number) {
  const { width: w, height: h } = g.canvas;
  for (let i = 0; i < n; i++) {
    g.fillStyle = r() < 0.5 ? `rgba(0,0,0,${alpha * r()})` : `rgba(255,255,255,${alpha * 0.6 * r()})`;
    const s = size * (0.4 + r());
    g.fillRect(r() * w, r() * h, s, s);
  }
}

export function floorTexture(kind: FloorKind): THREE.Texture {
  return canvasTexture(`floor-${kind}`, 1024, 1024, (g, r) => {
    const S = 1024;
    if (kind === "parquet") {
      // доска 100 × 400–900 мм вразбежку (1024 px = 1200 мм), разные тона, волокна и щели
      const px = S / 1200;
      const tones = ["#6b4e36", "#5d432e", "#74563b", "#664a33", "#58402c"];
      const bw = 100 * px;
      for (let x = 0; x < S; x += bw) {
        let y = -r() * 600 * px;
        while (y < S) {
          const len = (400 + r() * 500) * px;
          const base = tones[Math.floor(r() * tones.length)];
          g.fillStyle = base;
          g.fillRect(x, y, bw, len);
          // волокна: тонкие волнистые линии вдоль доски
          for (let k = 0; k < 7; k++) {
            g.strokeStyle = shade(base, 0.82 + r() * 0.1);
            g.globalAlpha = 0.5;
            g.lineWidth = 0.8 + r();
            g.beginPath();
            const gx = x + 4 + r() * (bw - 8);
            g.moveTo(gx, y);
            for (let s = 0; s <= 8; s++) g.lineTo(gx + Math.sin(s * 0.9 + k) * 2.2, y + (len * s) / 8);
            g.stroke();
          }
          g.globalAlpha = 1;
          g.fillStyle = "rgba(0,0,0,0.55)";
          g.fillRect(x, y, bw, 1.5);
          y += len;
        }
        g.fillStyle = "rgba(0,0,0,0.6)";
        g.fillRect(x, 0, 1.5, S);
      }
      speckle(g, r, 2500, 1.5, 0.12);
    } else if (kind === "tile") {
      // плитка 300 × 300 мм (4 × 4 на текстуру), затирка, крапинки «под гранит»
      const n = 4;
      const t = S / n;
      g.fillStyle = "#2b2926";
      g.fillRect(0, 0, S, S);
      for (let i = 0; i < n; i++) {
        for (let j = 0; j < n; j++) {
          const k = 0.9 + r() * 0.16;
          g.fillStyle = shade("#6a655d", k);
          g.fillRect(i * t + 3, j * t + 3, t - 6, t - 6);
        }
      }
      speckle(g, r, 9000, 2.2, 0.35);
      for (let i = 0; i <= n; i++) {
        g.fillStyle = "#2b2926";
        g.fillRect(i * t - 3, 0, 6, S);
        g.fillRect(0, i * t - 3, S, 6);
      }
    } else if (kind === "concrete") {
      g.fillStyle = "#5b5852";
      g.fillRect(0, 0, S, S);
      for (let i = 0; i < 60; i++) {
        const x = r() * S;
        const y = r() * S;
        const rad = 40 + r() * 160;
        const gr = g.createRadialGradient(x, y, 0, x, y, rad);
        gr.addColorStop(0, `rgba(${r() < 0.5 ? "0,0,0" : "255,255,255"},${0.05 + r() * 0.06})`);
        gr.addColorStop(1, "rgba(0,0,0,0)");
        g.fillStyle = gr;
        g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
      }
      speckle(g, r, 14000, 1.8, 0.3);
    } else {
      g.fillStyle = "#4c4842";
      g.fillRect(0, 0, S, S);
      speckle(g, r, 6000, 2, 0.15);
    }
  });
}

/** Капля крови на поверхности: эллипс с тёмным краем и хвостом вдоль полёта (вверх по текстуре), рядом мелкие брызги.
 * Тело капли занимает нижнюю половину текстуры, хвост — верхнюю: так эллипс пятна совпадает с данными, а хвост выходит за него. */
export function dropTexture(variant: number): THREE.Texture {
  return canvasTexture(
    `drop-${variant % 4}`,
    128,
    256,
    (g, r) => {
      const cx = 64;
      const cy = 192;
      const rx = 40;
      const ry = 56;
      // хвост: сужающийся язык вверх
      g.fillStyle = "#5e0f0a";
      g.beginPath();
      g.moveTo(cx - rx * 0.55, cy - ry * 0.4);
      g.quadraticCurveTo(cx - 6, cy - ry - 40, cx + (r() - 0.5) * 10, 8 + r() * 30);
      g.quadraticCurveTo(cx + 6, cy - ry - 40, cx + rx * 0.55, cy - ry * 0.4);
      g.fill();
      // тело с тёмным краем (кровь подсыхает от края)
      const gr = g.createRadialGradient(cx, cy, 4, cx, cy, ry);
      gr.addColorStop(0, "#7a1810");
      gr.addColorStop(0.75, "#6a120c");
      gr.addColorStop(1, "#3c0806");
      g.fillStyle = gr;
      g.beginPath();
      g.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
      g.fill();
      // зубчатый край и сателлиты
      for (let i = 0; i < 9; i++) {
        const a = -Math.PI / 2 + (r() - 0.5) * 2.2;
        const d = ry * (1.05 + r() * 0.5);
        g.beginPath();
        g.arc(cx + Math.cos(a) * d * 0.72, cy + Math.sin(a) * d, 1.5 + r() * 3.5, 0, Math.PI * 2);
        g.fill();
      }
      g.fillStyle = "rgba(255,230,220,0.18)";
      g.beginPath();
      g.ellipse(cx - 12, cy - 14, 8, 12, -0.4, 0, Math.PI * 2);
      g.fill();
    },
    false,
  );
}

/** Округлая капля на полу (падение почти под прямым углом): зубчатый край, без хвоста. */
export function roundDropTexture(): THREE.Texture {
  return canvasTexture(
    "drop-round",
    128,
    128,
    (g, r) => {
      const c = 64;
      g.fillStyle = "#4a0a07";
      g.beginPath();
      for (let i = 0; i <= 40; i++) {
        const a = (i / 40) * Math.PI * 2;
        const rad = 40 + (i % 2 ? 6 * r() : 0) + Math.sin(a * 5) * 2;
        g.lineTo(c + Math.cos(a) * rad, c + Math.sin(a) * rad);
      }
      g.fill();
      const gr = g.createRadialGradient(c, c, 2, c, c, 40);
      gr.addColorStop(0, "#7a1810");
      gr.addColorStop(1, "#5a0e09");
      g.fillStyle = gr;
      g.beginPath();
      g.arc(c, c, 34, 0, Math.PI * 2);
      g.fill();
      for (let i = 0; i < 6; i++) {
        const a = r() * Math.PI * 2;
        g.fillStyle = "#4a0a07";
        g.beginPath();
        g.arc(c + Math.cos(a) * (50 + r() * 10), c + Math.sin(a) * (50 + r() * 10), 1.5 + r() * 2.5, 0, Math.PI * 2);
        g.fill();
      }
    },
    false,
  );
}

/** Лужа: неровное пятно с тёмной кромкой и бликом. */
export function poolTexture(): THREE.Texture {
  return canvasTexture(
    "pool",
    256,
    256,
    (g, r) => {
      const c = 128;
      const pts: [number, number][] = [];
      for (let i = 0; i < 24; i++) {
        const a = (i / 24) * Math.PI * 2;
        const rad = 80 + r() * 38;
        pts.push([c + Math.cos(a) * rad, c + Math.sin(a) * rad * 0.85]);
      }
      const path = () => {
        g.beginPath();
        pts.forEach(([x, y], i) => {
          const [nx, ny] = pts[(i + 1) % pts.length];
          if (i === 0) g.moveTo((x + nx) / 2, (y + ny) / 2);
          else g.quadraticCurveTo(x, y, (x + nx) / 2, (y + ny) / 2);
        });
        g.closePath();
      };
      g.fillStyle = "#33060a";
      path();
      g.fill();
      g.save();
      g.translate(c, c);
      g.scale(0.9, 0.9);
      g.translate(-c, -c);
      const gr = g.createRadialGradient(c - 20, c - 20, 10, c, c, 120);
      gr.addColorStop(0, "#6e140d");
      gr.addColorStop(1, "#460a08");
      g.fillStyle = gr;
      path();
      g.fill();
      g.restore();
      g.fillStyle = "rgba(255,220,210,0.16)";
      g.beginPath();
      g.ellipse(c - 30, c - 34, 30, 12, -0.5, 0, Math.PI * 2);
      g.fill();
    },
    false,
  );
}
