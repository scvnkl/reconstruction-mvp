// Мебель и предметы из примитивов по полю model в деле. Размеры — из габаритов minMm/maxMm,
// лицевая сторона — от ближайшей стены (стул — к столу, ступень — вниз по лестнице).
// Это только вид: проверки, агенты и метрики модели не читают. Без model — серый ящик, как раньше.
// Мебель из скана (задание 21) приходит с поворотом yawDeg и основным цветом color — модель красится им.
import { Edges } from "@react-three/drei";
import type { ReactNode } from "react";
import * as THREE from "three";
import type { Case, CaseObject, Furniture } from "../types/generated";
import { floorAt } from "./navigation.ts";
import { floorTexture } from "./textures";
import { C } from "./palette";

type V3 = [number, number, number];

/** Цвет светлее (k > 0) или темнее (k < 0): для граней одного предмета из скана. */
function shade(hex: string, k: number): string {
  const c = new THREE.Color(hex);
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl);
  return `#${c.setHSL(hsl.h, hsl.s, Math.min(0.95, Math.max(0.04, hsl.l + k))).getHexString()}`;
}

/** Ящик: центр p, размеры s. */
function B({ p, s, c, o = 1, e, r = 0.85, m = 0, map }: { p: V3; s: V3; c: string; o?: number; e?: string; r?: number; m?: number; map?: THREE.Texture }) {
  return (
    <mesh position={p}>
      <boxGeometry args={s} />
      <meshStandardMaterial color={c} map={map} transparent={o < 1} opacity={o} depthWrite={o >= 1} roughness={r} metalness={m} />
      {e && <Edges color={e} />}
    </mesh>
  );
}

/** Вертикальный цилиндр от y0 до y1. */
function Cyl({ x, z, y0, y1, r, c, m = 0 }: { x: number; z: number; y0: number; y1: number; r: number; c: string; m?: number }) {
  return (
    <mesh position={[x, (y0 + y1) / 2, z]}>
      <cylinderGeometry args={[r, r, y1 - y0, 12]} />
      <meshStandardMaterial color={c} roughness={0.5} metalness={m} />
    </mesh>
  );
}

/** Стержень между двумя точками. */
function Rod({ a, b, r, c, m = 0.6 }: { a: V3; b: V3; r: number; c: string; m?: number }) {
  const va = new THREE.Vector3(...a);
  const vb = new THREE.Vector3(...b);
  const len = va.distanceTo(vb);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), vb.clone().sub(va).normalize());
  return (
    <mesh position={va.clone().add(vb).multiplyScalar(0.5)} quaternion={q}>
      <cylinderGeometry args={[r, r, len, 10]} />
      <meshStandardMaterial color={c} roughness={0.4} metalness={m} />
    </mesh>
  );
}

/** Детерминированный «случайный» ряд по строке: одинаковая расстановка при каждом открытии. */
function rng(seed: string) {
  let h = 2166136261;
  for (const ch of seed) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
}

const size = (f: Furniture): V3 => [f.maxMm[0] - f.minMm[0], f.maxMm[1] - f.minMm[1], f.maxMm[2] - f.minMm[2]];
const mid2 = (f: Furniture): [number, number] => [(f.minMm[0] + f.maxMm[0]) / 2, (f.minMm[2] + f.maxMm[2]) / 2];

/** Лицевая сторона мебели: единичный вектор по оси x или z. */
export function frontOf(c: Case, f: Furniture): [number, number] {
  const [cx, cz] = mid2(f);
  const { width: W, depth: D } = c.roomMm;
  if (f.model === "chair") {
    const desk = c.furniture
      .filter((o) => o.model === "desk" || o.model === "bench" || o.model === "table")
      .sort((a, b) => Math.hypot(mid2(a)[0] - cx, mid2(a)[1] - cz) - Math.hypot(mid2(b)[0] - cx, mid2(b)[1] - cz))[0];
    if (desk) {
      const dx = mid2(desk)[0] - cx;
      const dz = mid2(desk)[1] - cz;
      return Math.abs(dx) > Math.abs(dz) ? [Math.sign(dx), 0] : [0, Math.sign(dz)];
    }
  }
  if (f.model === "step" || f.model === "landing") {
    // вниз по лестнице: снаружи с этой стороны пол ниже, а с противоположной — выше (сначала ищем такую
    // сторону внутри комнаты, затем — напротив стены). Пол сбоку меряем в пяти точках вдоль стороны.
    const top = f.maxMm[1];
    const inRoom = (x: number, z: number) => x > 0 && z > 0 && x < W && z < D;
    const side = (dx: number, dz: number) => {
      const pts: [number, number][] = [0.1, 0.3, 0.5, 0.7, 0.9].map((k) =>
        dx !== 0
          ? [dx < 0 ? f.minMm[0] - 50 : f.maxMm[0] + 50, f.minMm[2] + k * (f.maxMm[2] - f.minMm[2])]
          : [f.minMm[0] + k * (f.maxMm[0] - f.minMm[0]), dz < 0 ? f.minMm[2] - 50 : f.maxMm[2] + 50],
      );
      const inside = pts.filter(([x, z]) => inRoom(x, z));
      return inside.length ? { room: true, min: Math.min(...inside.map(([x, z]) => floorAt(c, x, z))), max: Math.max(...inside.map(([x, z]) => floorAt(c, x, z))) } : { room: false, min: 0, max: 0 };
    };
    const dirs: [number, number][] = [[-1, 0], [1, 0], [0, -1], [0, 1]];
    for (const strict of [true, false]) {
      for (const [dx, dz] of dirs) {
        const here = side(dx, dz);
        const opp = side(-dx, -dz);
        if (!here.room || here.min >= top - 1) continue;
        if (strict ? opp.room && opp.max > top + 1 : !opp.room) return [dx, dz];
      }
    }
  }
  // от ближайшей стены — в комнату
  const walls: [number, number, number][] = [
    [f.minMm[0], 1, 0],
    [W - f.maxMm[0], -1, 0],
    [f.minMm[2], 0, 1],
    [D - f.maxMm[2], 0, -1],
  ];
  walls.sort((a, b) => a[0] - b[0]);
  return [walls[0][1], walls[0][2]];
}

// ---------- мебель: локальная система — начало в центре основания, лицо к +z, ширина по x ----------

function Desk({ w, h, d }: { w: number; h: number; d: number }) {
  const leg = 40;
  return (
    <>
      <B p={[0, h - 15, 0]} s={[w, 30, d]} c={C.wood} e={C.furnitureEdge} />
      {[-1, 1].flatMap((sx) => [-1, 1].map((sz) => <B key={`${sx}${sz}`} p={[sx * (w / 2 - leg), (h - 30) / 2, sz * (d / 2 - leg)]} s={[leg, h - 30, leg]} c={C.metal} m={0.5} />))}
      <B p={[w / 2 - 230, (h - 30) / 2, 0]} s={[400, h - 60, d - 80]} c={C.woodDark} e={C.furnitureEdge} />
      {/* монитор, клавиатура, бумаги */}
      <B p={[0, h + 20, -d / 2 + 160]} s={[220, 10, 160]} c={C.plastic} />
      <B p={[0, h + 140, -d / 2 + 160]} s={[40, 230, 30]} c={C.plastic} />
      <B p={[0, h + 320, -d / 2 + 140]} s={[Math.min(560, w - 100), 340, 30]} c={C.plastic} />
      <mesh position={[0, h + 320, -d / 2 + 124]}>
        <planeGeometry args={[Math.min(520, w - 140), 300]} />
        <meshStandardMaterial color={C.screen} emissive={C.screen} emissiveIntensity={0.25} />
      </mesh>
      <B p={[0, h + 12, d / 2 - 260]} s={[440, 22, 140]} c={C.plastic} />
      <B p={[-w / 2 + 260, h + 5, d / 2 - 260]} s={[210, 8, 297]} c={C.paper} />
    </>
  );
}

function Chair({ w, h, d, tint }: { w: number; h: number; d: number; tint?: string }) {
  const seat = Math.min(470, h * 0.5);
  const cloth = tint ?? C.cloth;
  return (
    <>
      <B p={[0, seat, 0]} s={[w * 0.9, 40, d * 0.9]} c={cloth} e={C.furnitureEdge} />
      <B p={[0, (seat + h) / 2 + 20, -d / 2 + 40]} s={[w * 0.9, h - seat - 40, 40]} c={cloth} e={C.furnitureEdge} />
      {[-1, 1].flatMap((sx) => [-1, 1].map((sz) => <Cyl key={`${sx}${sz}`} x={sx * (w / 2 - 50)} z={sz * (d / 2 - 50)} y0={0} y1={seat - 20} r={14} c={C.metal} m={0.7} />))}
    </>
  );
}

function Shelf({ w, h, d, id }: { w: number; h: number; d: number; id: string }) {
  const n = Math.max(2, Math.round(h / 450));
  const rnd = rng(id);
  const books: ReactNode[] = [];
  for (let i = 0; i < n; i++) {
    const y0 = (i * h) / n + 22;
    const room = h / n - 60;
    let x = -w / 2 + 50;
    while (x < w / 2 - 120) {
      const bw = 50 + rnd() * 90;
      const gap = rnd() < 0.12;
      if (!gap && i < n) {
        const bh = Math.min(room, room * (0.55 + rnd() * 0.4));
        const tone = [C.binderA, C.binderB, C.binderC, C.cardboard][Math.floor(rnd() * 4)];
        books.push(<B key={`${i}-${x}`} p={[x + bw / 2, y0 + bh / 2, 0]} s={[bw - 6, bh, d * 0.75]} c={tone} />);
      }
      x += bw + (gap ? 120 : 0);
    }
  }
  return (
    <>
      {[-1, 1].map((sx) => <B key={sx} p={[sx * (w / 2 - 12), h / 2, 0]} s={[25, h, d]} c={C.metal} m={0.4} e={C.furnitureEdge} />)}
      <B p={[0, h / 2, -d / 2 + 5]} s={[w, h, 10]} c={C.woodDark} />
      {Array.from({ length: n + 1 }, (_, i) => <B key={`s${i}`} p={[0, Math.min(h - 11, (i * h) / n + 11), 0]} s={[w - 30, 22, d]} c={C.metal} m={0.4} />)}
      {books}
    </>
  );
}

/** Стремянка: лежит, если высота меньше длины (опрокинута), иначе стоит. В локальной системе длина — по x. */
function Ladder({ l, h, wd }: { l: number; h: number; wd: number }) {
  const rungs = Math.max(2, Math.floor(l / 280));
  if (h < l) {
    return (
      <>
        {[-1, 1].map((s) => <B key={s} p={[0, 18, s * (wd / 2 - 25)]} s={[l, 36, 45]} c={C.alu} m={0.7} r={0.35} e={C.furnitureEdge} />)}
        {Array.from({ length: rungs }, (_, i) => <B key={i} p={[-l / 2 + ((i + 0.5) * l) / rungs, 18, 0]} s={[60, 22, wd - 60]} c={C.alu} m={0.7} r={0.35} />)}
        {/* задние ножки на шарнире у верхнего конца лежат под углом */}
        <group position={[l / 2 - 40, h - 30, 0]} rotation={[0, 0, Math.atan2(h - 60, l * 0.8)]}>
          {[-1, 1].map((s) => <B key={s} p={[-l * 0.4, 0, s * (wd / 2 - 40)]} s={[l * 0.8, 30, 40]} c={C.alu} m={0.7} r={0.35} />)}
        </group>
      </>
    );
  }
  const a = Math.atan2(wd / 2, h);
  return (
    <>
      {[-1, 1].map((side) => (
        <group key={side} position={[0, 0, side * wd * 0.25]} rotation={[side * a, 0, 0]}>
          {[-1, 1].map((s) => <B key={s} p={[s * (l / 2 - 25), h / 2, 0]} s={[40, h, 40]} c={C.alu} m={0.7} />)}
          {side < 0 && Array.from({ length: Math.floor(h / 280) }, (_, i) => <B key={i} p={[0, 250 + i * 280, 0]} s={[l - 50, 20, 70]} c={C.alu} m={0.7} />)}
        </group>
      ))}
    </>
  );
}

function Sink({ w, h, d }: { w: number; h: number; d: number }) {
  return (
    <>
      <B p={[0, (h - 40) / 2, 0]} s={[w, h - 40, d - 30]} c={C.ceramic} e={C.furnitureEdge} r={0.6} />
      <B p={[0, h - 20, 0]} s={[w, 40, d]} c={C.counter} e={C.furnitureEdge} />
      <B p={[-w * 0.2, h + 1, 0]} s={[w * 0.42, 4, d * 0.55]} c={C.basin} m={0.6} r={0.3} />
      <Cyl x={-w * 0.2} z={-d / 2 + 60} y0={h} y1={h + 260} r={14} c={C.alu} m={0.9} />
      <Rod a={[-w * 0.2, h + 260, -d / 2 + 60]} b={[-w * 0.2, h + 260, -d / 2 + 200]} r={12} c={C.alu} />
      {/* сушилка: поддон и штыри */}
      <B p={[w * 0.25, h + 10, 0]} s={[w * 0.35, 20, d * 0.6]} c={C.plastic} />
      {Array.from({ length: 8 }, (_, i) => (
        <Cyl key={i} x={w * 0.25 + ((i % 4) - 1.5) * (w * 0.07)} z={(Math.floor(i / 4) - 0.5) * d * 0.3} y0={h + 20} y1={h + 150} r={5} c={C.plastic} />
      ))}
    </>
  );
}

function Bench({ w, h, d, id }: { w: number; h: number; d: number; id: string }) {
  const doors = Math.max(2, Math.round(w / 600));
  const rnd = rng(id);
  return (
    <>
      <B p={[0, 50, 30]} s={[w - 40, 100, d - 100]} c={C.bg} />
      <B p={[0, (h - 40) / 2 + 50, 0]} s={[w - 20, h - 140, d - 40]} c={C.ceramic} r={0.6} />
      {Array.from({ length: doors }, (_, i) => (
        <group key={i} position={[-w / 2 + ((i + 0.5) * w) / doors, (h - 40) / 2 + 50, d / 2 - 18]}>
          <B p={[0, 0, 0]} s={[w / doors - 20, h - 170, 8]} c={C.ceramic} e={C.furnitureEdge} r={0.6} />
          <B p={[w / doors / 2 - 60, h / 2 - 160, 8]} s={[12, 120, 14]} c={C.alu} m={0.8} />
        </group>
      ))}
      <B p={[0, h - 20, 0]} s={[w + 20, 40, d]} c={C.counter} e={C.furnitureEdge} r={0.5} />
      {/* посуда на свободной части стола */}
      {Array.from({ length: 3 }, (_, i) => {
        const x = -w / 2 + 250 + i * 160;
        const z = (rnd() - 0.5) * d * 0.4;
        const tall = 140 + rnd() * 90;
        return (
          <mesh key={i} position={[x, h + tall / 2, z]}>
            <cylinderGeometry args={[18 + rnd() * 10, 45, tall, 14]} />
            <meshStandardMaterial color={C.glass} transparent opacity={0.45} roughness={0.1} depthWrite={false} />
          </mesh>
        );
      })}
    </>
  );
}

function Device({ w, h, d }: { w: number; h: number; d: number }) {
  return (
    <>
      <B p={[0, h * 0.45, 0]} s={[w * 0.95, h * 0.9, d * 0.9]} c={C.ceramic} e={C.furnitureEdge} r={0.5} />
      <B p={[-w * 0.15, h * 0.55, d * 0.45 + 2]} s={[w * 0.45, h * 0.35, 6]} c={C.screen} />
      {[0, 1].map((i) => (
        <mesh key={i} position={[w * 0.25, h * (0.65 - i * 0.25), d * 0.45 + 12]} rotation={[Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[28, 28, 24, 16]} />
          <meshStandardMaterial color={C.plastic} />
        </mesh>
      ))}
    </>
  );
}

function FumeHood({ w, h, d, roomH, baseY }: { w: number; h: number; d: number; roomH: number; baseY: number }) {
  const low = Math.min(900, h * 0.4);
  const top = 260;
  const open = h - low - top;
  return (
    <>
      <B p={[0, low / 2, 0]} s={[w, low, d]} c={C.ceramic} e={C.furnitureEdge} r={0.6} />
      <B p={[0, low + 15, 0]} s={[w, 30, d]} c={C.counter} />
      {[-1, 1].map((s) => <B key={s} p={[s * (w / 2 - 25), low + open / 2, 0]} s={[50, open, d]} c={C.ceramic} e={C.furnitureEdge} r={0.6} />)}
      <B p={[0, low + open / 2, -d / 2 + 15]} s={[w, open, 30]} c={C.woodDark} />
      <B p={[0, h - top / 2, 0]} s={[w, top, d]} c={C.ceramic} e={C.furnitureEdge} r={0.6} />
      <B p={[0, low + open * 0.62, d / 2 - 30]} s={[w - 100, open * 0.55, 12]} c={C.glass} o={0.25} e={C.alu} />
      {roomH - baseY - h > 40 && <Cyl x={0} z={-d / 4} y0={h} y1={roomH - baseY} r={110} c={C.alu} m={0.8} />}
    </>
  );
}

function WindowFrame({ w, h, d }: { w: number; h: number; d: number }) {
  const t = 60;
  return (
    <>
      <B p={[0, t / 2, 0]} s={[w, t, d]} c={C.frame} />
      <B p={[0, h - t / 2, 0]} s={[w, t, d]} c={C.frame} />
      {[-1, 0, 1].map((s) => <B key={s} p={[s * (w / 2 - t / 2), h / 2, 0]} s={[t, h, d]} c={C.frame} />)}
      <B p={[-w / 4, h / 2, 0]} s={[w / 2 - t, h - 2 * t, 6]} c={C.glass} o={0.18} />
      {/* правая створка на проветривании: верх отклонён внутрь */}
      <group position={[w / 4, t, d / 2]} rotation={[0.07, 0, 0]}>
        <B p={[0, (h - 2 * t) / 2, 0]} s={[w / 2 - t, h - 2 * t, 6]} c={C.glass} o={0.22} e={C.frame} />
      </group>
      <B p={[0, -15, d / 2 + 80]} s={[w + 120, 30, 220]} c={C.ceramic} />
    </>
  );
}

function Door({ w, h, d }: { w: number; h: number; d: number }) {
  const t = 60;
  return (
    <>
      {[-1, 1].map((s) => <B key={s} p={[s * (w / 2 - t / 2), h / 2, 0]} s={[t, h, d + 40]} c={C.frame} />)}
      <B p={[0, h - t / 2, 0]} s={[w, t, d + 40]} c={C.frame} />
      <B p={[0, (h - t) / 2, 0]} s={[w - 2 * t, h - t, Math.max(20, d * 0.6)]} c={C.woodDark} e={C.furnitureEdge} />
      <Rod a={[w / 2 - t - 90, h * 0.47, d / 2 + 30]} b={[w / 2 - t - 230, h * 0.47, d / 2 + 30]} r={10} c={C.alu} />
    </>
  );
}

function Step({ w, h, d }: { w: number; h: number; d: number }) {
  const concrete = floorTexture("concrete");
  return (
    <>
      <B p={[0, (h - 20) / 2, 0]} s={[w, h - 20, d]} c="#8a847a" map={concrete} e={C.edge} r={0.9} />
      <B p={[0, h - 10, 15]} s={[w, 20, d + 30]} c="#bdb6aa" map={concrete} r={0.8} />
      <B p={[0, h - 4, d / 2 + 5]} s={[w, 10, 50]} c={C.nosing} r={0.9} />
    </>
  );
}

function Cabinet({ w, h, d, tint }: { w: number; h: number; d: number; tint?: string }) {
  return (
    <>
      <B p={[0, h / 2, 0]} s={[w, h, d]} c={tint ? shade(tint, -0.06) : C.woodDark} e={C.furnitureEdge} />
      {[-1, 1].map((s) => (
        <group key={s}>
          <B p={[s * w / 4, h / 2, d / 2 + 4]} s={[w / 2 - 20, h - 40, 8]} c={tint ?? C.wood} e={C.furnitureEdge} />
          <B p={[s * 40, h / 2, d / 2 + 16]} s={[12, 140, 14]} c={C.alu} m={0.8} />
        </group>
      ))}
    </>
  );
}

// ---------- мебель из скана: категории RoomPlan без своей модели выше (задание 21) ----------

function Table({ w, h, d, tint = C.wood }: { w: number; h: number; d: number; tint?: string }) {
  const leg = Math.min(50, w / 10);
  return (
    <>
      <B p={[0, h - 15, 0]} s={[w, 30, d]} c={tint} e={C.furnitureEdge} />
      {[-1, 1].flatMap((sx) => [-1, 1].map((sz) => <B key={`${sx}${sz}`} p={[sx * (w / 2 - leg), (h - 30) / 2, sz * (d / 2 - leg)]} s={[leg, h - 30, leg]} c={shade(tint, -0.12)} />))}
    </>
  );
}

function Bed({ w, h, d, tint = "#6b6f78" }: { w: number; h: number; d: number; tint?: string }) {
  // изголовье у стены (−z), матрас и подушка
  const base = Math.min(h * 0.4, 300);
  const top = Math.min(h, 560);
  return (
    <>
      <B p={[0, base / 2, 0]} s={[w, base, d]} c={shade(tint, -0.1)} e={C.furnitureEdge} />
      <B p={[0, (base + top) / 2, 30]} s={[w - 40, top - base, d - 100]} c={tint} e={C.furnitureEdge} r={0.95} />
      <B p={[0, top + 50, -d / 2 + 260]} s={[w * 0.7, 100, 340]} c={shade(tint, 0.18)} r={0.95} />
      <B p={[0, Math.max(h, top + 200) / 2, -d / 2 + 30]} s={[w, Math.max(h, top + 200), 60]} c={shade(tint, -0.16)} e={C.furnitureEdge} />
    </>
  );
}

function Sofa({ w, h, d, tint = "#5a4a48" }: { w: number; h: number; d: number; tint?: string }) {
  const seat = Math.min(h * 0.5, 450);
  const back = Math.min(220, d * 0.28);
  const arm = Math.min(200, w * 0.12);
  return (
    <>
      <B p={[0, seat / 2, back / 2]} s={[w - 2 * arm, seat, d - back]} c={tint} e={C.furnitureEdge} r={0.95} />
      <B p={[0, h / 2, -d / 2 + back / 2]} s={[w, h, back]} c={shade(tint, -0.06)} e={C.furnitureEdge} r={0.95} />
      {[-1, 1].map((sx) => (
        <B key={sx} p={[sx * (w / 2 - arm / 2), (seat + 160) / 2, back / 2]} s={[arm, seat + 160, d - back]} c={shade(tint, -0.04)} e={C.furnitureEdge} r={0.95} />
      ))}
    </>
  );
}

function Appliance({ w, h, d, tint = "#d6d6d2" }: { w: number; h: number; d: number; tint?: string }) {
  // корпус, шов дверцы и ручка на лицевой стороне (+z)
  const split = h > 1200 ? h * 0.62 : h * 0.86;
  return (
    <>
      <B p={[0, h / 2, 0]} s={[w, h, d]} c={tint} e={C.furnitureEdge} r={0.4} />
      <B p={[0, split, d / 2 + 2]} s={[w - 20, 10, 4]} c={shade(tint, -0.3)} />
      <B p={[w / 2 - 50, split - Math.min(300, split / 3), d / 2 + 14]} s={[20, Math.min(400, split / 2), 20]} c={C.alu} m={0.8} />
    </>
  );
}

function Tv({ w, h, d, tint = C.plastic }: { w: number; h: number; d: number; tint?: string }) {
  const t = Math.min(d, 60);
  return (
    <>
      <B p={[0, h / 2, -d / 2 + t / 2]} s={[w, h, t]} c={tint} e={C.furnitureEdge} />
      <mesh position={[0, h / 2, -d / 2 + t + 1]}>
        <planeGeometry args={[w - 40, h - 40]} />
        <meshStandardMaterial color={C.screen} emissive={C.screen} emissiveIntensity={0.15} />
      </mesh>
    </>
  );
}

function Toilet({ w, h, d, tint = "#e8e8e4" }: { w: number; h: number; d: number; tint?: string }) {
  const seat = Math.min(h, 420);
  return (
    <>
      <B p={[0, seat / 2, d * 0.1]} s={[w * 0.8, seat, d * 0.75]} c={tint} e={C.furnitureEdge} r={0.3} />
      <B p={[0, Math.max(h, seat + 300) / 2 + seat / 2, -d / 2 + 90]} s={[w, Math.max(h - seat, 300), 180]} c={tint} e={C.furnitureEdge} r={0.3} />
    </>
  );
}

function Bathtub({ w, h, d, tint = "#e8e8e4" }: { w: number; h: number; d: number; tint?: string }) {
  return (
    <>
      <B p={[0, h / 2, 0]} s={[w, h, d]} c={tint} e={C.furnitureEdge} r={0.3} />
      <mesh position={[0, h + 1, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[w - 140, d - 140]} />
        <meshStandardMaterial color={shade(tint, -0.25)} roughness={0.3} />
      </mesh>
    </>
  );
}

/** Перила: стойки и поручень на 900 мм над ступенями с той стороны, где пол выше. Строятся в координатах комнаты. */
function Rail({ c, f }: { c: Case; f: Furniture }) {
  const [sx, sy, sz] = size(f);
  void sy;
  const alongX = sx > sz;
  const len = alongX ? sx : sz;
  const [cx, cz] = mid2(f);
  // сторона лестницы — где пол выше
  const probe = (s: number) => (alongX ? floorAt(c, cx, s < 0 ? f.minMm[2] - 60 : f.maxMm[2] + 60) : floorAt(c, s < 0 ? f.minMm[0] - 60 : f.maxMm[0] + 60, cz));
  const side = probe(-1) >= probe(1) ? -1 : 1;
  const posts: V3[] = [];
  const n = Math.max(2, Math.round(len / 300));
  for (let i = 0; i <= n; i++) {
    const s = (alongX ? f.minMm[0] : f.minMm[2]) + Math.min(len - 30, Math.max(30, (i * len) / n));
    const x = alongX ? s : cx;
    const z = alongX ? cz : s;
    const fx = alongX ? x : side < 0 ? f.minMm[0] - 60 : f.maxMm[0] + 60;
    const fz = alongX ? (side < 0 ? f.minMm[2] - 60 : f.maxMm[2] + 60) : z;
    posts.push([x, floorAt(c, fx, fz), z]);
  }
  return (
    <>
      {posts.map((p, i) => (
        <Rod key={i} a={p} b={[p[0], p[1] + (i === 0 ? 1000 : 900), p[2]]} r={i === 0 ? 30 : 9} c={i === 0 ? C.woodDark : C.alu} />
      ))}
      {posts.slice(1).map((p, i) => (
        <Rod key={`h${i}`} a={[posts[i][0], posts[i][1] + 900, posts[i][2]]} b={[p[0], p[1] + 900, p[2]]} r={28} c={C.wood} m={0.1} />
      ))}
    </>
  );
}

/** Мебель по модели. Возвращает null, если модели нет: тогда рисуется ящик. */
export function FurnitureModel({ c, f }: { c: Case; f: Furniture }) {
  if (!f.model) return null;
  if (f.model === "rail") return <Rail c={c} f={f} />;
  const [sx, sy, sz] = size(f);
  const [cx, cz] = mid2(f);
  // поворот из скана — вокруг центра ящика, поверх лицевой стороны, найденной в его осях
  const yaw = ((f.yawDeg ?? 0) * Math.PI) / 180;
  const tint = f.color ?? undefined;
  if (f.model === "ladder") {
    const alongX = sx >= sz;
    return (
      <group position={[cx, f.minMm[1], cz]} rotation={[0, (alongX ? 0 : Math.PI / 2) + yaw, 0]}>
        <Ladder l={alongX ? sx : sz} h={sy} wd={alongX ? sz : sx} />
      </group>
    );
  }
  const [fx, fz] = frontOf(c, f);
  const rot = Math.atan2(fx, fz);
  // ширина — поперёк лица, глубина — вдоль
  const w = fx !== 0 ? sz : sx;
  const d = fx !== 0 ? sx : sz;
  const h = sy;
  const body = (() => {
    switch (f.model) {
      case "desk":
        return <Desk w={w} h={h} d={d} />;
      case "chair":
        return <Chair w={w} h={h} d={d} tint={tint} />;
      case "shelf":
        return <Shelf w={w} h={h} d={d} id={f.id} />;
      case "sink":
        return <Sink w={w} h={h} d={d} />;
      case "bench":
        return <Bench w={w} h={h} d={d} id={f.id} />;
      case "device":
        return <Device w={w} h={h} d={d} />;
      case "fume_hood":
        return <FumeHood w={w} h={h} d={d} roomH={c.roomMm.height} baseY={f.minMm[1]} />;
      case "window":
        return <WindowFrame w={w} h={h} d={d} />;
      case "door":
        return <Door w={w} h={h} d={d} />;
      case "step":
      case "landing":
        return <Step w={w} h={h} d={d} />;
      case "cabinet":
        return <Cabinet w={w} h={h} d={d} tint={tint} />;
      case "table":
        return <Table w={w} h={h} d={d} tint={tint} />;
      case "bed":
        return <Bed w={w} h={h} d={d} tint={tint} />;
      case "sofa":
        return <Sofa w={w} h={h} d={d} tint={tint} />;
      case "appliance":
        return <Appliance w={w} h={h} d={d} tint={tint} />;
      case "tv":
        return <Tv w={w} h={h} d={d} tint={tint} />;
      case "toilet":
        return <Toilet w={w} h={h} d={d} tint={tint} />;
      case "bathtub":
        return <Bathtub w={w} h={h} d={d} tint={tint} />;
      default:
        return null;
    }
  })();
  if (!body) return null;
  return (
    <group position={[cx, f.minMm[1], cz]} rotation={[0, rot + yaw, 0]} userData={{ furnitureId: f.id }}>
      {body}
    </group>
  );
}

// ---------- предметы: точка pointMm — где предмет лежит (низ предмета) ----------

function ItemBody({ model, id }: { model: NonNullable<CaseObject["model"]>; id: string }) {
  const tilt = (rng(id)() - 0.5) * 1.2;
  switch (model) {
    case "mug":
      return (
        <>
          <mesh position={[0, 48, 0]}>
            <cylinderGeometry args={[42, 38, 96, 20]} />
            <meshStandardMaterial color={C.mug} roughness={0.4} />
          </mesh>
          <mesh position={[0, 95, 0]} rotation={[-Math.PI / 2, 0, 0]}>
            <circleGeometry args={[36, 20]} />
            <meshStandardMaterial color={C.bg} />
          </mesh>
          <mesh position={[46, 50, 0]}>
            <torusGeometry args={[24, 7, 8, 16, Math.PI * 1.3]} />
            <meshStandardMaterial color={C.mug} />
          </mesh>
        </>
      );
    case "stand":
      return (
        <>
          <B p={[0, 7, 0]} s={[220, 14, 140]} c={C.metal} m={0.7} r={0.4} />
          <Cyl x={-70} z={0} y0={14} y1={660} r={7} c={C.alu} m={0.9} />
          <B p={[-40, 470, 0]} s={[70, 30, 30]} c={C.metal} m={0.7} />
          <mesh position={[10, 470, 0]} rotation={[Math.PI / 2, 0, 0]}>
            <torusGeometry args={[35, 5, 8, 20]} />
            <meshStandardMaterial color={C.alu} metalness={0.9} roughness={0.3} />
          </mesh>
        </>
      );
    case "box":
      return (
        <group rotation={[0, tilt, 0]}>
          <B p={[0, 140, 0]} s={[420, 280, 320]} c={C.cardboard} e={C.furnitureEdge} />
          <group position={[0, 280, 160]} rotation={[-0.9, 0, 0]}>
            <B p={[0, 0, 70]} s={[410, 6, 140]} c={C.cardboard} />
          </group>
          <B p={[0, 4, 330]} s={[200, 8, 150]} c={C.paper} />
        </group>
      );
    case "briefcase":
      return (
        <group rotation={[0, tilt, 0]}>
          <B p={[0, 55, 0]} s={[430, 110, 320]} c={C.leather} e={C.furnitureEdge} r={0.5} />
          <mesh position={[0, 55, 175]} rotation={[0, 0, 0]}>
            <torusGeometry args={[55, 10, 8, 16, Math.PI]} />
            <meshStandardMaterial color={C.leather} />
          </mesh>
          {[-1, 1].map((s) => <B key={s} p={[s * 120, 70, 162]} s={[40, 30, 6]} c={C.alu} m={0.9} />)}
        </group>
      );
    case "glasses":
      return (
        <group rotation={[0, tilt, 0]}>
          {[-1, 1].map((s) => (
            <mesh key={s} position={[s * 32, 6, 0]} rotation={[-Math.PI / 2, 0, 0]}>
              <torusGeometry args={[24, 3, 6, 20]} />
              <meshStandardMaterial color={C.plastic} />
            </mesh>
          ))}
          <Rod a={[-8, 6, 0]} b={[8, 6, 0]} r={3} c={C.plastic} />
          {[-1, 1].map((s) => <Rod key={`t${s}`} a={[s * 56, 6, 0]} b={[s * 60, 4, -120]} r={2.5} c={C.plastic} />)}
        </group>
      );
    case "bag":
      return <B p={[0, 150, 0]} s={[350, 300, 150]} c={C.cloth} e={C.furnitureEdge} />;
    case "phone":
      return <B p={[0, 4, 0]} s={[75, 8, 155]} c={C.plastic} />;
    default:
      return null;
  }
}

export function ItemModel({ o }: { o: CaseObject }) {
  if (!o.model || !o.pointMm || o.model === "ladder") return null;
  return (
    <group position={o.pointMm as V3} userData={{ objectId: o.id }}>
      <ItemBody model={o.model} id={o.id} />
    </group>
  );
}
