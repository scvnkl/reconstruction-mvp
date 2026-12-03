// Камера: обзор комнаты и перелёт к выбранному объекту. Координаты дела переводятся в метры через toM.
import { CameraControls } from "@react-three/drei";
import { useEffect, useRef } from "react";
import { useScene } from "../state/scene";
import type { Case } from "../types/generated";
import { positionOf } from "./caseGeometry.ts";
import { toM } from "./units.ts";

export function overview(c: Case): { eye: [number, number, number]; target: [number, number, number] } {
  // Камера со стороны +X (против западной стены), сверху: вся комната в кадре при любом roomMm
  const { width: w, height: h, depth: d } = c.roomMm;
  const target = toM([w * 0.5, h * 0.2, d * 0.5]);
  const diag = Math.hypot(w, h, d) * 0.001;
  const dir = [0.85, 0.75, 0.38];
  const len = Math.hypot(...dir);
  const dist = diag * 1.38;
  const eye = target.map((v, i) => v + (dir[i] / len) * dist) as [number, number, number];
  return { eye, target };
}

export function CameraRig({ c, resetKey }: { c: Case; resetKey: number }) {
  const ref = useRef<CameraControls>(null);
  const selected = useScene((s) => s.selectedId);
  const bpa = useScene((s) => s.bpa);

  useEffect(() => {
    const { eye, target } = overview(c);
    ref.current?.setLookAt(...eye, ...target, false);
  }, [c]);

  useEffect(() => {
    if (!resetKey) return;
    const { eye, target } = overview(c);
    ref.current?.setLookAt(...eye, ...target, true);
  }, [c, resetKey]);

  useEffect(() => {
    if (!selected) return;
    let p = positionOf(c, selected);
    if (!p) return;
    // у узора брызг с расчётом смотрим между стеной и областью происхождения, чтобы видеть обе
    const origin = bpa[selected]?.medianMm;
    if (origin) p = [(p[0] + origin[0]) / 2, (p[1] + origin[1]) / 2, (p[2] + origin[2]) / 2];
    const isPattern = c.patterns.some((x) => x.id === selected);
    const t = toM(p);
    // смотрим на объект с отступом в сторону центра комнаты и сверху
    const cx = (c.roomMm.width / 2) * 0.001;
    const cz = (c.roomMm.depth / 2) * 0.001;
    const dx = cx - t[0];
    const dz = cz - t[2];
    const len = Math.hypot(dx, dz) || 1;
    const pattern = c.patterns.find((x) => x.id === selected);
    const surface = pattern && c.surfaces.find((x) => x.id === pattern.surfaceId);
    if (surface && Math.abs(surface.normal[1]) < 0.7) {
      // стена: смотрим сбоку и сверху, чтобы нити расходились веером от стены
      const n = surface.normal;
      const lateral = [-n[2], 0, n[0]];
      const dir = [n[0] * 0.75 + lateral[0] * 0.65, 0.55, n[2] * 0.75 + lateral[2] * 0.65];
      const k = 3.4 / Math.hypot(...dir);
      ref.current?.setLookAt(t[0] + dir[0] * k, t[1] + dir[1] * k, t[2] + dir[2] * k, t[0], t[1], t[2], true);
      return;
    }
    const dist = isPattern ? 3.2 : 1.8;
    ref.current?.setLookAt(t[0] + (dx / len) * dist, t[1] + 1.2, t[2] + (dz / len) * dist, t[0], t[1], t[2], true);
  }, [c, selected, bpa]);

  return <CameraControls ref={ref} makeDefault minDistance={0.4} maxDistance={20} smoothTime={0.6} />;
}
