// Подписи людей в 3D уходят с номеров улик и друг с друга (раскладка — labelLayout.placeLabels).
// Раз в 120 мс сцена меряет, где стоят подписи и номера, и сдвигает подписи переменными --lx, --ly.
// Основа подписи берётся от точки привязки drei Html, а не от её прямоугольника: сдвиг и его плавность замер не меняют.
import { useFrame, useThree } from "@react-three/fiber";
import { useRef } from "react";
import { placeLabels, type Rect } from "./labelLayout.ts";

const rectOf = (r: DOMRect): Rect => ({ x0: r.left, y0: r.top, x1: r.right, y1: r.bottom });

export function PersonLabels() {
  const gl = useThree((s) => s.gl);
  const next = useRef(0);
  useFrame(({ clock }) => {
    if (clock.elapsedTime < next.current) return;
    next.current = clock.elapsedTime + 0.12;
    const root = gl.domElement.closest(".scene-root");
    if (!root) return;
    const labels: HTMLElement[] = [];
    const base: Rect[] = [];
    root.querySelectorAll<HTMLElement>(".scene-label.person").forEach((el) => {
      const anchor = el.parentElement?.getBoundingClientRect();
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      if (!anchor || w < 1 || h < 1) return;
      labels.push(el);
      // без сдвига подпись стоит над головой по центру: translate(-50%, -100%) от точки привязки
      base.push({ x0: anchor.left - w / 2, y0: anchor.top - h, x1: anchor.left + w / 2, y1: anchor.top });
    });
    if (!labels.length) return;
    const avoid: Rect[] = [];
    root.querySelectorAll<HTMLElement>(".scene-tag button, .scene-tag-text").forEach((el) => {
      const r = el.getBoundingClientRect();
      if (r.width >= 1 && r.height >= 1) avoid.push(rectOf(r));
    });
    placeLabels(base, avoid, rectOf(gl.domElement.getBoundingClientRect())).forEach((s, i) => {
      const el = labels[i];
      const lx = `${Math.round(s.dx)}px`;
      const ly = `${Math.round(s.dy)}px`;
      if (el.style.getPropertyValue("--lx") === lx && el.style.getPropertyValue("--ly") === ly) return;
      el.style.setProperty("--lx", lx);
      el.style.setProperty("--ly", ly);
    });
  });
  return null;
}
