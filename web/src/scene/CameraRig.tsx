// Камера: общий план при открытии дела, обзор комнаты и перелёт к выбранному объекту.
// Перелёты кинематографичные (дуга, разгон и торможение, кашетирование кадра); при сокращении движения —
// мгновенная смена кадра. Любое действие пользователя мышью прерывает перелёт, уход из вида — тоже.
// Вход с плана (scene/entry.ts): первый кадр — вид сверху, совпадающий с планом, затем наклон к обзору или к улике.
// Выход в план — обратно: облёт к южной стороне и подъём в тот же кадр сверху, затем раздел проявляет план.
import { CameraControls } from "@react-three/drei";
import { useFrame, useThree } from "@react-three/fiber";
import { useCallback, useEffect, useRef } from "react";
import * as THREE from "three";
import { sceneIdOf, useScene } from "../state/scene";
import type { Case } from "../types/generated";
import { positionOf } from "./caseGeometry.ts";
import { easeInOutCubic, establishing, flightMs, FOV, nearZenith, planTop, shotAt, type Shot, tiltAt, tiltMs, untiltAt } from "./cinema.ts";
import { entryPending, entryPhase, exiting, useEntry } from "./entry.ts";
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
  /** Откуда: берётся в первом нарисованном кадре перелёта — скрытая сцена начинает его, когда её покажут. */
  from: Shot | null;
  to: Shot;
  start: number | null;
  ms: number | null;
  /** arc — дуга между кадрами; tilt — наклон от вида сверху (вход с плана); untilt — обратно в вид сверху (выход в план). */
  kind: "arc" | "tilt" | "untilt";
  /** Ключ выхода в план: по прилёту камера отвечает top. */
  exit?: number;
}

/** Куда смотреть на выбранный объект: кадр объекта или, если места у него нет, обзор. */
function targetShot(c: Case, id: string | null, bpa: Record<string, { medianMm?: number[] }>): Shot {
  return (id && shotFor(c, id, bpa[id]?.medianMm as [number, number, number] | undefined)) || overview(c);
}

/** live — сцена рисует кадры; когда перестаёт (уход из вида или раздела), перелёт прерывается. */
export function CameraRig({ c, resetKey, live = true }: { c: Case; resetKey: number; live?: boolean }) {
  const ref = useRef<CameraControls>(null);
  const flight = useRef<Flight | null>(null);
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const selected = useScene((s) => sceneIdOf(s.selectedId));
  const bpa = useScene((s) => s.bpa);
  const setCinema = useScene((s) => s.setCinema);

  /** Объектив: длинный у вида сверху, обычный (FOV) в остальном; ближняя плоскость отодвигается вместе с камерой. */
  const lens = useCallback(
    (fov = FOV, distance = 0) => {
      const near = fov < FOV - 0.01 ? Math.min(0.4, Math.max(0.05, distance * 0.005)) : 0.05;
      if (camera.fov === fov && camera.near === near) return;
      camera.fov = fov;
      camera.near = near;
      camera.updateProjectionMatrix();
    },
    [camera],
  );

  const current = useCallback((): Shot | null => {
    const cc = ref.current;
    if (!cc) return null;
    const eye = cc.getPosition(new THREE.Vector3()).toArray() as Shot["eye"];
    const target = cc.getTarget(new THREE.Vector3()).toArray() as Shot["target"];
    return { eye, target, fov: camera.fov };
  }, [camera]);

  const put = useCallback(
    (s: Shot) => {
      const cc = ref.current;
      if (!cc) return;
      lens(s.fov, Math.hypot(s.eye[0] - s.target[0], s.eye[1] - s.target[1], s.eye[2] - s.target[2]));
      cc.setLookAt(...s.eye, ...s.target, false);
      // сразу применить: объектив и положение меняются в одном кадре
      cc.update(0);
    },
    [lens],
  );

  const cut = useCallback(
    (to: Shot) => {
      flight.current = null;
      setCinema(false);
      put(to);
    },
    [put, setCinema],
  );

  const fly = useCallback(
    (to: Shot, opts: { ms?: number; kind?: Flight["kind"] } = {}) => {
      // идёт выход в план: камера летит в кадр сверху, свои перелёты (выбор, обзор) его не перебивают
      if (exiting()) return;
      if (reducedMotion()) return cut(to);
      flight.current = { from: null, to, start: null, ms: opts.ms ?? null, kind: opts.kind ?? "arc" };
    },
    [cut],
  );

  // пользователь взялся за камеру — перелёт прерывается там, где он есть
  useEffect(() => {
    const cc = ref.current;
    if (!cc) return;
    const stop = () => {
      // выход в план мышью не прерывается: «План» уже нажат, камера выравнивается под него
      if (!flight.current || flight.current.kind === "untilt") return;
      flight.current = null;
      setCinema(false);
    };
    cc.addEventListener("controlstart", stop);
    return () => cc.removeEventListener("controlstart", stop);
  }, [setCinema]);

  // сцену скрыли (другой вид, другой раздел) — перелёт прерывается, а не доигрывается рывком при возвращении
  useEffect(() => {
    if (live) return;
    flight.current = null;
    setCinema(false);
  }, [live, setCinema]);

  // вход с плана: в кадре сцены, после эффектов выбора — вход перекрывает их перелёты
  const seen = useRef({ key: 0, frames: 0, went: false, exit: false });
  // где камера была до выхода в план: если человек передумает, она вернётся сюда
  const before = useRef<Shot | null>(null);
  const entryStep = (aspect: number) => {
    const e = useEntry.getState().entry;
    if (!e || e.phase === "done") return;
    const s = seen.current;
    if (e.key !== s.key) {
      seen.current = { key: e.key, frames: 0, went: false, exit: e.phase === "back" };
      if (e.phase === "back" && e.frame) {
        const top = planTop(c.roomMm, e.frame, aspect);
        // камера ещё летела (наклон входа, перелёт к улике) — возвращаться туда, куда она летела, а не в середину пути
        const was = flight.current;
        before.current = was && was.kind !== "untilt" ? was.to : before.current && was?.kind === "untilt" ? before.current : current();
        if (reducedMotion()) {
          cut(top);
          entryPhase(e.key, "top");
        } else {
          setCinema(false);
          flight.current = { from: null, to: top, start: null, ms: null, kind: "untilt", exit: e.key };
        }
        return;
      }
      if (e.phase === "jump" || !e.frame) {
        cut(targetShot(c, e.then, useScene.getState().bpa));
        entryPhase(e.key, "done");
      } else cut(planTop(c.roomMm, e.frame, aspect));
      return;
    }
    // кадр сверху нарисован дважды — план можно растворять
    if (e.phase === "cut" && ++s.frames >= 2) entryPhase(e.key, "ready");
    if (e.phase === "go" && !s.went) {
      s.went = true;
      // передумали выходить в план — назад, где камера была; иначе — к обзору или к улике
      const back = s.exit && before.current;
      fly(back ? before.current! : targetShot(c, e.then, useScene.getState().bpa), { kind: "tilt" });
      entryPhase(e.key, "done");
    }
  };

  useFrame((state) => {
    entryStep(state.size.width / Math.max(1, state.size.height));
    // пока план лежит поверх кадра сверху, камера стоит: иначе план и сцена разъедутся
    const ph = useEntry.getState().entry?.phase;
    if (ph === "cut" || ph === "ready" || ph === "top") return;
    const f = flight.current;
    if (!f || !ref.current) return;
    const now = performance.now();
    if (f.start === null || !f.from) {
      const from = current();
      if (!from) return;
      f.from = from;
      f.start = now;
      // из зенита — только наклоном: прямой перелёт провернул бы кадр рывком
      if (f.kind === "arc" && nearZenith(from)) f.kind = "tilt";
      f.ms ??= f.kind === "untilt" ? tiltMs(f.to, from) : f.kind === "tilt" ? tiltMs(from, f.to) : flightMs(from, f.to);
      // кашетирование — у перелётов; наклон с плана идёт без полос: план спокойно ложится в перспективу
      setCinema(f.kind === "arc");
    }
    const k = (now - f.start) / f.ms!;
    let s: Shot;
    if (f.kind === "tilt") s = tiltAt(f.from, f.to, k);
    else if (f.kind === "untilt") s = untiltAt(f.from, f.to, k);
    else {
      s = shotAt(f.from, f.to, k);
      const f0 = f.from.fov ?? FOV;
      s.fov = f0 + ((f.to.fov ?? FOV) - f0) * easeInOutCubic(Math.min(1, k));
    }
    put(k >= 1 ? f.to : s);
    if (k >= 1) {
      flight.current = null;
      setCinema(false);
      // кадр сверху нарисован — раздел может проявлять план
      if (f.exit) entryPhase(f.exit, "top");
    }
  });

  // открытие дела: общий план, затем пролёт к обзору (если сцену открыли не с плана — тогда первый кадр даёт вход)
  useEffect(() => {
    if (entryPending()) return;
    const o = overview(c);
    cut(establishing(o));
    const id = requestAnimationFrame(() => !entryPending() && fly(o, { ms: 2600 }));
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

  // для сквозных тестов: куда смотрит камера (проекция точки в NDC), объектив и идёт ли перелёт
  useEffect(() => {
    if (typeof window === "undefined") return;
    const probe = {
      project: (p: [number, number, number]) => new THREE.Vector3(...p).project(camera).toArray(),
      fov: () => camera.fov,
      flying: () => !!flight.current,
      kind: () => flight.current?.kind ?? null,
    };
    (window as unknown as { nitCamera?: typeof probe }).nitCamera = probe;
    return () => {
      const w = window as unknown as { nitCamera?: typeof probe };
      if (w.nitCamera === probe) delete w.nitCamera;
    };
  }, [camera]);

  return <CameraControls ref={ref} makeDefault minDistance={0.4} maxDistance={80} smoothTime={0.35} />;
}
