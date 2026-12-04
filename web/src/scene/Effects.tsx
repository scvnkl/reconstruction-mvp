// Эффект сканирования при открытии дела, нити доски в 3D, замер кадров в секунду.
import { Line } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { memo, useRef } from "react";
import * as THREE from "three";
import { useScene } from "../state/scene";
import type { Case, Thread } from "../types/generated";
import { confirmedThreads, positionOf } from "./caseGeometry.ts";
import { LOW_FPS, LOW_FPS_SECONDS } from "./modes";
import { C } from "./palette";
import { entryPending } from "./entry.ts";

const SWEEP_S = 1.6;

/** Светящаяся плоскость один раз проходит комнату вдоль X. */
export function ScanSweep({ c }: { c: Case }) {
  const ref = useRef<THREE.Mesh>(null);
  const start = useRef<number | null>(null);
  const { width: w, height: h, depth: d } = c.roomMm;
  useFrame(({ clock }) => {
    const m = ref.current;
    if (!m) return;
    // при входе с плана сканирование не идёт: кадр сверху должен совпасть с планом, без лишнего света
    if (start.current === null) start.current = entryPending() ? -Infinity : clock.elapsedTime;
    const k = (clock.elapsedTime - start.current) / SWEEP_S;
    m.visible = k < 1;
    m.position.x = k * w;
    (m.material as THREE.MeshBasicMaterial).opacity = 0.45 * Math.sin(Math.PI * Math.min(1, k));
  });
  return (
    <mesh ref={ref} position={[0, h / 2, d / 2]} rotation={[0, Math.PI / 2, 0]}>
      <planeGeometry args={[d, h]} />
      <meshBasicMaterial color={C.scan} transparent opacity={0} blending={THREE.AdditiveBlending} side={THREE.DoubleSide} depthWrite={false} />
    </mesh>
  );
}

/** Подтверждённые нити доски между объектами, у которых есть место в комнате. */
function BoardThreads3DBody({ c, stateThreads }: { c: Case; stateThreads: Thread[] }) {
  const on = useScene((s) => s.showBoardThreads);
  if (!on) return null;
  const lines = confirmedThreads(c, stateThreads)
    .map((t) => ({ t, a: positionOf(c, t.from), b: positionOf(c, t.to) }))
    .filter((x) => x.a && x.b);
  return (
    <>
      {lines.map(({ t, a, b }) => (
        <Line key={t.id} points={[a!, b!]} color={C.thread} lineWidth={1.2} transparent opacity={0.8} />
      ))}
    </>
  );
}

/** Средний FPS раз в полсекунды; onLow — если ниже порога дольше LOW_FPS_SECONDS. */
export function FpsMonitor({ onFps, onLow }: { onFps: (fps: number) => void; onLow: () => void }) {
  const acc = useRef({ frames: 0, since: -1, lowSince: -1, fired: false });
  useFrame(({ clock }) => {
    const a = acc.current;
    const now = clock.elapsedTime;
    if (a.since < 0) a.since = now;
    a.frames++;
    if (now - a.since >= 0.5) {
      const fps = a.frames / (now - a.since);
      onFps(fps);
      a.frames = 0;
      a.since = now;
      if (fps < LOW_FPS && now > 2) {
        if (a.lowSince < 0) a.lowSince = now;
        if (!a.fired && now - a.lowSince > LOW_FPS_SECONDS) {
          a.fired = true;
          onLow();
        }
      } else {
        a.lowSince = -1;
      }
    }
  });
  return null;
}

/** Не перерисовывается на каждом кадре плеера: зависит только от своих данных. */
export const BoardThreads3D = memo(BoardThreads3DBody);
