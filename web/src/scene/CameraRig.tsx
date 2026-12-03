// Камера: общий план при открытии дела, обзор комнаты и перелёт к выбранному объекту.
// Перелёты кинематографичные (дуга, разгон и торможение, кашетирование кадра); при сокращении движения —
// мгновенная смена кадра. Любое действие пользователя мышью прерывает перелёт.
import { CameraControls } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { useCallback, useEffect, useRef } from "react";
import * as THREE from "three";
import { sceneIdOf, useScene } from "../state/scene";
import type { Case } from "../types/generated";
import { positionOf } from "./caseGeometry.ts";
import { establishing, flightMs, shotAt, type Shot } from "./cinema.ts";
import { toM } from "./units.ts";

export function overview(c: Case): Shot {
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

/** Кадр для выбранного объекта или null, если у объекта нет места на сцене. */
export function shotFor(c: Case, id: string, origin?: [number, number, number]): Shot | null {
  let p = positionOf(c, id);
  if (!p) return null;
  // у узора брызг с расчётом смотрим между стеной и областью происхождения, чтобы видеть обе
  if (origin) p = [(p[0] + origin[0]) / 2, (p[1] + origin[1]) / 2, (p[2] + origin[2]) / 2];
  const t = toM(p);
  const pattern = c.patterns.find((x) => x.id === id);
  const surface = pattern && c.surfaces.find((x) => x.id === pattern.surfaceId);
  if (surface && Math.abs(surface.normal[1]) < 0.7) {
    // стена: смотрим сбоку и сверху, чтобы нити расходились веером от стены
    const n = surface.normal;
    const lateral = [-n[2], 0, n[0]];
    const dir = [n[0] * 0.75 + lateral[0] * 0.65, 0.55, n[2] * 0.75 + lateral[2] * 0.65];
    const k = 3.4 / Math.hypot(...dir);
    return { eye: [t[0] + dir[0] * k, t[1] + dir[1] * k, t[2] + dir[2] * k], target: t };
  }
  // смотрим на объект с отступом в сторону центра комнаты и сверху
  const cx = (c.roomMm.width / 2) * 0.001;
  const cz = (c.roomMm.depth / 2) * 0.001;
  const dx = cx - t[0];
  const dz = cz - t[2];
  const len = Math.hypot(dx, dz) || 1;
  const dist = pattern ? 3.2 : 1.8;
  return { eye: [t[0] + (dx / len) * dist, t[1] + 1.2, t[2] + (dz / len) * dist], target: t };
}

/** Кадр на место события: сбоку от линии действия (from — горизонтальное направление к камере), сверху под 40°;
 * чем шире событие, тем дальше камера. Камера остаётся внутри комнаты: если сбоку не хватает места — поднимается выше. */
export function shotAround(c: Case, p: readonly number[], radiusMm = 1000, from: [number, number] = [1, 0]): Shot {
  const t = toM(p);
  const dist = Math.max(3.6, radiusMm * 0.0034);
  const len = Math.hypot(from[0], from[1]) || 1;
  const d = [from[0] / len, from[1] / len];
  const pad = 0.25;
  const lim = (v: number, dv: number, size: number) => (dv > 1e-6 ? (size - pad - v) / dv : dv < -1e-6 ? (pad - v) / dv : Infinity);
  const room = [c.roomMm.width * 0.001, c.roomMm.depth * 0.001];
  const flat = Math.max(0.6, Math.min(Math.cos(0.7) * dist, lim(t[0], d[0], room[0]), lim(t[2], d[1], room[1])));
  const up = Math.min(Math.sqrt(Math.max(0, dist * dist - flat * flat)), c.roomMm.height * 0.001 * 1.6 - t[1]);
  return { eye: [t[0] + d[0] * flat, t[1] + Math.max(1.2, up), t[2] + d[1] * flat], target: t };
}

const reducedMotion = () => typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;

interface Flight {
  from: Shot;
  to: Shot;
  start: number;
  ms: number;
}

export function CameraRig({ c, resetKey }: { c: Case; resetKey: number }) {
  const ref = useRef<CameraControls>(null);
  const flight = useRef<Flight | null>(null);
  const selected = useScene((s) => sceneIdOf(s.selectedId));
  const bpa = useScene((s) => s.bpa);
  const setCinema = useScene((s) => s.setCinema);

  const current = useCallback((): Shot | null => {
    const cc = ref.current;
    if (!cc) return null;
    const eye = cc.getPosition(new THREE.Vector3()).toArray() as Shot["eye"];
    const target = cc.getTarget(new THREE.Vector3()).toArray() as Shot["target"];
    return { eye, target };
  }, []);

  const cut = useCallback((to: Shot) => {
    flight.current = null;
    setCinema(false);
    ref.current?.setLookAt(...to.eye, ...to.target, false);
  }, [setCinema]);

  const fly = useCallback(
    (to: Shot, ms?: number) => {
      const from = current();
      if (!from || reducedMotion()) return cut(to);
      flight.current = { from, to, start: performance.now(), ms: ms ?? flightMs(from, to) };
      setCinema(true);
    },
    [current, cut, setCinema],
  );

  // пользователь взялся за камеру — перелёт прерывается там, где он есть
  useEffect(() => {
    const cc = ref.current;
    if (!cc) return;
    const stop = () => {
      if (!flight.current) return;
      flight.current = null;
      setCinema(false);
    };
    cc.addEventListener("controlstart", stop);
    return () => cc.removeEventListener("controlstart", stop);
  }, [setCinema]);

  useFrame(() => {
    const f = flight.current;
    const cc = ref.current;
    if (!f || !cc) return;
    const k = (performance.now() - f.start) / f.ms;
    const s = shotAt(f.from, f.to, k);
    cc.setLookAt(...s.eye, ...s.target, false);
    if (k >= 1) {
      flight.current = null;
      setCinema(false);
    }
  });

  // открытие дела: общий план, затем пролёт к обзору
  useEffect(() => {
    const o = overview(c);
    cut(establishing(o));
    const id = requestAnimationFrame(() => fly(o, 2600));
    return () => cancelAnimationFrame(id);
  }, [c, cut, fly]);

  useEffect(() => {
    if (resetKey) fly(overview(c));
  }, [c, resetKey, fly]);

  useEffect(() => {
    if (!selected) return;
    const shot = shotFor(c, selected, bpa[selected]?.medianMm as [number, number, number] | undefined);
    if (shot) fly(shot);
  }, [c, selected, bpa, fly]);

  const focus = useScene((s) => s.focus);
  useEffect(() => {
    if (focus) fly(shotAround(c, focus.at, focus.radius, focus.from));
  }, [c, focus, fly]);

  useEffect(() => () => setCinema(false), [setCinema]);

  return <CameraControls ref={ref} makeDefault minDistance={0.4} maxDistance={20} smoothTime={0.35} />;
}
