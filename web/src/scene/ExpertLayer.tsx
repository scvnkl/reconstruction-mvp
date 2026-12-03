// Ответ эксперта по крови в сцене: нити от пятен к точкам у медианы (рост по очереди за 1,5 с),
// облако Монте-Карло, эллипсоид 5–95 % с подписью высоты, стрелки дорожки капель на полу.
import { Html } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { memo, useMemo, useRef } from "react";
import * as THREE from "three";
import { useScene } from "../state/scene";
import type { BpaResult, Case, DripResult } from "../types/generated";
import { C } from "./palette";
import { ru } from "./units.ts";

export const GROW_TOTAL_S = 1.5;
const GROW_ONE_S = 0.45;

function GrowingThreads({ r }: { r: BpaResult }) {
  const start = useRef<number | null>(null);
  const geom = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(
        new Float32Array(r.threads.length * 6),
        3,
      ),
    );
    return g;
  }, [r]);
  useFrame(({ clock }) => {
    if (start.current === null) start.current = clock.elapsedTime;
    const el = clock.elapsedTime - start.current;
    const n = r.threads.length;
    const stagger = n > 1 ? (GROW_TOTAL_S - GROW_ONE_S) / (n - 1) : 0;
    const pos = geom.getAttribute("position") as THREE.BufferAttribute;
    r.threads.forEach((t, i) => {
      const k = Math.min(1, Math.max(0, (el - i * stagger) / GROW_ONE_S));
      const e = t.startMm.map((v, j) => v + (t.endMm[j] - v) * k);
      pos.setXYZ(2 * i, t.startMm[0], t.startMm[1], t.startMm[2]);
      pos.setXYZ(2 * i + 1, e[0], e[1], e[2]);
    });
    pos.needsUpdate = true;
  });
  return (
    <lineSegments geometry={geom}>
      <lineBasicMaterial color={C.thread} linewidth={2} />
    </lineSegments>
  );
}

function OriginRegion({ r }: { r: BpaResult }) {
  const cloud = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(r.cloudMm.flat(), 3),
    );
    return g;
  }, [r]);
  const center = r.p5Mm.map((v, i) => (v + r.p95Mm[i]) / 2) as [
    number,
    number,
    number,
  ];
  const radii = r.p5Mm.map((v, i) => Math.max(10, (r.p95Mm[i] - v) / 2)) as [
    number,
    number,
    number,
  ];
  const [lo, hi] = r.heightRangeMm;
  return (
    <group>
      <points geometry={cloud}>
        <pointsMaterial
          color={C.cloud}
          size={3}
          sizeAttenuation={false}
          transparent
          opacity={0.85}
        />
      </points>
      <mesh position={center} scale={radii}>
        <sphereGeometry args={[1, 32, 16]} />
        <meshBasicMaterial
          color={C.ellipsoid}
          transparent
          opacity={0.18}
          depthWrite={false}
        />
      </mesh>
      <mesh position={r.medianMm as [number, number, number]}>
        <sphereGeometry args={[18, 16, 8]} />
        <meshBasicMaterial color={C.text} />
      </mesh>
      {/* подпись сбоку-сверху от облака, чтобы не закрывать его */}
      <Html position={[center[0], center[1] + radii[1], center[2]]}>
        <div className="scene-label strong origin">
          Область происхождения: высота {ru(lo / 1000)}–{ru(hi / 1000)} м
          <small>по {r.stainIds.length} пятнам, интервал 5–95 %</small>
        </div>
      </Html>
    </group>
  );
}

function DripArrows({ c, d }: { c: Case; d: DripResult }) {
  const dir = new THREE.Vector3(d.directionXZ[0], 0, d.directionXZ[1]);
  const q = new THREE.Quaternion().setFromUnitVectors(
    new THREE.Vector3(1, 0, 0),
    dir.lengthSq() ? dir.normalize() : new THREE.Vector3(1, 0, 0),
  );
  const stains = c.stains.filter((s) => d.stainIds.includes(s.id));
  return (
    <group>
      {stains.map((s) => (
        <group
          key={s.id}
          position={[s.positionMm[0], 6, s.positionMm[2]]}
          quaternion={q}
        >
          <mesh position={[90, 0, 0]} rotation={[0, 0, -Math.PI / 2]}>
            <coneGeometry args={[55, 130, 3]} />
            <meshBasicMaterial color={C.thread} />
          </mesh>
          <mesh position={[0, 0, 0]}>
            <boxGeometry args={[180, 4, 22]} />
            <meshBasicMaterial color={C.thread} />
          </mesh>
        </group>
      ))}
      {stains[0] && (
        <Html
          position={[
            stains[0].positionMm[0],
            80,
            stains[0].positionMm[2] - 150,
          ]}
          center
          className="scene-label"
        >
          Дорожка капель
          <small>согласованность направлений R = {ru(d.resultantLength, 2)}</small>
        </Html>
      )}
    </group>
  );
}

function ExpertLayerBody({ c }: { c: Case }) {
  const bpa = useScene((s) => s.bpa);
  const drips = useScene((s) => s.drips);
  return (
    <>
      {Object.values(bpa).map((r) => (
        <group key={r.patternId}>
          <GrowingThreads r={r} />
          <OriginRegion r={r} />
        </group>
      ))}
      {Object.values(drips).map((d) => (
        <DripArrows key={d.patternId} c={c} d={d} />
      ))}
    </>
  );
}

/** Не перерисовывается на каждом кадре плеера: зависит только от своих данных. */
export const ExpertLayer = memo(ExpertLayerBody);
