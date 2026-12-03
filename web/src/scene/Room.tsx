// Комната из примитивов: стены по roomMm, мебель по furniture, зоны пола по rectMm, пятна на поверхностях.
// Всё в миллиметрах внутри группы мира (units.ts).
import { Edges, Html } from "@react-three/drei";
import { useMemo } from "react";
import * as THREE from "three";
import { sceneIdOf, useScene } from "../state/scene";
import type { Case } from "../types/generated";
import { FurnitureModel, ItemModel } from "./models";
import { C } from "./palette";

const GRID_STEP_MM = 500;

function FloorGrid({ w, d }: { w: number; d: number }) {
  const geom = useMemo(() => {
    const pts: number[] = [];
    for (let x = 0; x <= w + 1; x += GRID_STEP_MM) pts.push(x, 1, 0, x, 1, d);
    for (let z = 0; z <= d + 1; z += GRID_STEP_MM) pts.push(0, 1, z, w, 1, z);
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
    return g;
  }, [w, d]);
  return (
    <lineSegments geometry={geom}>
      <lineBasicMaterial color={C.grid} />
    </lineSegments>
  );
}

function Zones({ c, roomArea }: { c: Case; roomArea: number }) {
  const hovered = useScene((s) => s.hoveredId);
  const selected = useScene((s) => sceneIdOf(s.selectedId));
  const { hover, select } = useScene.getState();
  // Зона на всю комнату (сама лаборатория) не подсвечивается: она перекрыла бы остальные
  const zones = c.places.filter((p) => p.rectMm && (p.rectMm[2] - p.rectMm[0]) * (p.rectMm[3] - p.rectMm[1]) < 0.9 * roomArea);
  return (
    <>
      {zones.map((p) => {
        const [x0, z0, x1, z1] = p.rectMm as number[];
        const on = hovered === p.id || selected === p.id;
        return (
          <group key={p.id} position={[(x0 + x1) / 2, 3, (z0 + z1) / 2]}>
            <mesh
              rotation={[-Math.PI / 2, 0, 0]}
              onPointerOver={(e) => (e.stopPropagation(), hover(p.id))}
              onPointerOut={() => hover(null)}
              onClick={(e) => (e.stopPropagation(), select(p.id))}
            >
              <planeGeometry args={[x1 - x0, z1 - z0]} />
              <meshBasicMaterial color={on ? C.zoneHover : C.zone} transparent opacity={on ? 0.28 : 0.1} depthWrite={false} />
              <Edges color={on ? C.zoneHover : C.zone} />
            </mesh>
            {on && (
              <Html position={[0, 40, 0]} center className="scene-label">
                {p.label}
              </Html>
            )}
          </group>
        );
      })}
    </>
  );
}

function Stains({ c }: { c: Case }) {
  const surfaces = new Map(c.surfaces.map((s) => [s.id, s]));
  return (
    <>
      {c.stains.map((s) => {
        const surf = surfaces.get(s.surfaceId);
        if (!surf) return null;
        const n = new THREE.Vector3(...surf.normal);
        const up = new THREE.Vector3(...surf.up);
        const right = new THREE.Vector3(...surf.right);
        // эллипс пятна: длинная ось вдоль направления полёта; увеличен для видимости (пятна 4–6 мм)
        const g = (s.directionDeg * Math.PI) / 180;
        const along = up.clone().multiplyScalar(Math.cos(g)).add(right.clone().multiplyScalar(Math.sin(g)));
        const across = new THREE.Vector3().crossVectors(n, along);
        const basis = new THREE.Matrix4().makeBasis(across, along, n);
        const q = new THREE.Quaternion().setFromRotationMatrix(basis);
        const p = new THREE.Vector3(...s.positionMm).add(n.clone().multiplyScalar(2));
        const k = 6;
        return (
          <mesh key={s.id} position={p} quaternion={q} scale={[(s.widthMm * k) / 2, (s.lengthMm * k) / 2, 1]}>
            <circleGeometry args={[1, 20]} />
            <meshBasicMaterial color={C.stain} side={THREE.DoubleSide} transparent opacity={s.reviewed ? 0.95 : 0.4} />
          </mesh>
        );
      })}
    </>
  );
}

/** Плинтус по периметру: помогает глазу читать пол и стены в полупрозрачной комнате. */
function Baseboards({ w, d }: { w: number; d: number }) {
  const h = 80;
  const t = 18;
  const strips: [number, number, number, number][] = [
    [w / 2, t / 2, w, t],
    [w / 2, d - t / 2, w, t],
    [t / 2, d / 2, t, d],
    [w - t / 2, d / 2, t, d],
  ];
  return (
    <>
      {strips.map(([x, z, sx, sz], i) => (
        <mesh key={i} position={[x, h / 2, z]}>
          <boxGeometry args={[sx, h, sz]} />
          <meshStandardMaterial color={C.nosing} />
        </mesh>
      ))}
    </>
  );
}

/** primitives=false — режим скана: стены, пол и мебель даёт скан, остаются зоны и пятна. */
export function Room({ c, primitives = true }: { c: Case; primitives?: boolean }) {
  const { width: w, height: h, depth: d } = c.roomMm;
  return (
    <group>
      {primitives && (
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[w / 2, 0, d / 2]} receiveShadow>
          <planeGeometry args={[w, d]} />
          <meshStandardMaterial color={C.floor} />
        </mesh>
      )}
      <FloorGrid w={w} d={d} />
      {primitives && (
        <mesh position={[w / 2, h / 2, d / 2]}>
          <boxGeometry args={[w, h, d]} />
          <meshStandardMaterial color={C.wall} side={THREE.BackSide} transparent opacity={0.55} />
          <Edges color={C.edge} />
        </mesh>
      )}
      {primitives && <Baseboards w={w} d={d} />}
      {primitives && c.furniture.map((f) => {
        if (f.model) return <FurnitureModel key={f.id} c={c} f={f} />;
        const size = f.maxMm.map((v, i) => v - f.minMm[i]) as [number, number, number];
        const center = f.maxMm.map((v, i) => (v + f.minMm[i]) / 2) as [number, number, number];
        // тонкие рамы (окно, дверь) — только контур, чтобы не закрывать комнату
        const frame = Math.min(...size) < 120;
        return (
          <mesh key={f.id} position={center} castShadow={!frame}>
            <boxGeometry args={size} />
            <meshStandardMaterial color={C.furniture} transparent opacity={frame ? 0.08 : 0.85} depthWrite={!frame} />
            <Edges color={C.furnitureEdge} />
          </mesh>
        );
      })}
      {/* предметы рисуются и в режиме скана: на скане их может не быть или они мелкие */}
      {c.objects.map((o) => <ItemModel key={o.id} o={o} />)}
      <Zones c={c} roomArea={w * d} />
      <Stains c={c} />
    </group>
  );
}
