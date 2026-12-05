// Комната из примитивов: стены по roomMm (или по контуру floorMm у комнаты из скана), мебель по furniture,
// зоны пола по rectMm, пятна на поверхностях.
// Всё в миллиметрах внутри группы мира (units.ts).
import { Edges, Html } from "@react-three/drei";
import { memo, useMemo } from "react";
import * as THREE from "three";
import { sceneIdOf, useScene } from "../state/scene";
import { AfterFirstFrame } from "./AfterFirstFrame";
import type { Case } from "../types/generated";
import { type P2, floorPolygon, insideSpans, wallSegments } from "./footprint.ts";
import { FurnitureModel, ItemModel } from "./models";
import { C } from "./palette";
import { FLOOR_TILE_MM, dropTexture, floorTexture, roundDropTexture } from "./textures";

const GRID_STEP_MM = 500;

/** Пол: текстура покрытия из scene.floor с повтором по размеру комнаты, иначе ровный тёмный пол. */
function Floor({ c }: { c: Case }) {
  const { width: w, depth: d } = c.roomMm;
  const kind = c.scene.floor;
  const poly = c.floorMm ? floorPolygon(c) : null;
  const map = useMemo(() => {
    if (!kind) return null;
    const t = floorTexture(kind).clone();
    t.needsUpdate = true;
    // у пола по контуру координаты текстуры — миллиметры, у прямоугольного — доли
    if (poly) t.repeat.set(1 / FLOOR_TILE_MM[kind], 1 / FLOOR_TILE_MM[kind]);
    else t.repeat.set(w / FLOOR_TILE_MM[kind], d / FLOOR_TILE_MM[kind]);
    return t;
  }, [kind, w, d, poly]);
  const shape = useMemo(() => (poly ? new THREE.Shape(poly.map(([x, z]) => new THREE.Vector2(x, -z))) : null), [poly]);
  if (shape)
    return (
      <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <shapeGeometry args={[shape]} />
        {map ? <meshStandardMaterial map={map} roughness={kind === "tile" ? 0.45 : 0.7} /> : <meshStandardMaterial color={C.floor} />}
      </mesh>
    );
  return (
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[w / 2, 0, d / 2]} receiveShadow>
      <planeGeometry args={[w, d]} />
      {map ? <meshStandardMaterial map={map} roughness={kind === "tile" ? 0.45 : 0.7} /> : <meshStandardMaterial color={C.floor} />}
    </mesh>
  );
}

/** Сетка 0,5 м поверх пола — мерная, а не декоративная; на текстуре пола — едва заметна. Только внутри контура. */
function FloorGrid({ w, d, faint = false, poly }: { w: number; d: number; faint?: boolean; poly?: P2[] | null }) {
  const geom = useMemo(() => {
    const pts: number[] = [];
    if (poly) {
      for (let x = 0; x <= w + 1; x += GRID_STEP_MM) for (const [a, b] of insideSpans(poly, Math.min(Math.max(x, 0.5), w - 0.5), true)) pts.push(x, 1, a, x, 1, b);
      for (let z = 0; z <= d + 1; z += GRID_STEP_MM) for (const [a, b] of insideSpans(poly, Math.min(Math.max(z, 0.5), d - 0.5), false)) pts.push(a, 1, z, b, 1, z);
    } else {
      for (let x = 0; x <= w + 1; x += GRID_STEP_MM) pts.push(x, 1, 0, x, 1, d);
      for (let z = 0; z <= d + 1; z += GRID_STEP_MM) pts.push(0, 1, z, w, 1, z);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
    return g;
  }, [w, d, poly]);
  return (
    <lineSegments geometry={geom}>
      <lineBasicMaterial color={faint ? C.text : C.grid} transparent={faint} opacity={faint ? 0.08 : 1} />
    </lineSegments>
  );
}

/** Масштабная линейка на полу снаружи комнаты, вдоль ближней к камере обзора стены (z = depth): L-образная,
 *  по 1 м в каждую сторону, чёрно-белые деления по 10 см — как линейка, которую кладут рядом со следом на фото осмотра. */
function ScaleL({ w, d }: { w: number; d: number }) {
  const cx = Math.round(w * 0.15);
  const cz = d + 200;
  const seg = 100;
  const width = 40;
  const parts: { pos: [number, number, number]; size: [number, number, number]; dark: boolean }[] = [];
  for (let i = 0; i < 10; i++) {
    parts.push({ pos: [cx + width / 2 + seg / 2 + i * seg, 2, cz], size: [seg, 4, width], dark: i % 2 === 1 });
    parts.push({ pos: [cx, 2, cz + width / 2 + seg / 2 + i * seg], size: [width, 4, seg], dark: i % 2 === 1 });
  }
  return (
    <group>
      <mesh position={[cx, 2, cz]}>
        <boxGeometry args={[width, 4, width]} />
        <meshStandardMaterial color={C.scaleDark} />
      </mesh>
      {parts.map((p, i) => (
        <mesh key={i} position={p.pos}>
          <boxGeometry args={p.size} />
          <meshStandardMaterial color={p.dark ? C.scaleDark : C.scaleLight} roughness={0.8} />
        </mesh>
      ))}
      <AfterFirstFrame>
        <Html position={[cx + width / 2 + 500, 0, cz + 140]} center className="scene-scale" zIndexRange={[10, 0]}>
          1 м
        </Html>
      </AfterFirstFrame>
    </group>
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
              <AfterFirstFrame>
                <Html position={[0, 40, 0]} center className="scene-label">
                  {p.label}
                </Html>
              </AfterFirstFrame>
            )}
          </group>
        );
      })}
    </>
  );
}

/** Пятна крови: капля с тёмной кромкой и хвостом по направлению полёта, почти круглые — без хвоста.
 * Пятна 3–7 мм на масштабе комнаты не видны, поэтому увеличены в k раз; форма и направление — из данных. */
function Stains({ c }: { c: Case }) {
  const surfaces = new Map(c.surfaces.map((s) => [s.id, s]));
  const k = 6;
  return (
    <>
      {c.stains.map((s, i) => {
        const surf = surfaces.get(s.surfaceId);
        if (!surf) return null;
        const n = new THREE.Vector3(...surf.normal);
        const up = new THREE.Vector3(...surf.up);
        const right = new THREE.Vector3(...surf.right);
        const g = (s.directionDeg * Math.PI) / 180;
        const along = up.clone().multiplyScalar(Math.cos(g)).add(right.clone().multiplyScalar(Math.sin(g)));
        const across = new THREE.Vector3().crossVectors(n, along);
        const basis = new THREE.Matrix4().makeBasis(across, along, n);
        const q = new THREE.Quaternion().setFromRotationMatrix(basis);
        const round = s.lengthMm / s.widthMm < 1.15;
        // в текстуре капли тело — 62 % ширины и 44 % высоты, его центр на четверти высоты снизу
        const w = round ? (s.widthMm * k) / 0.66 : (s.widthMm * k) / 0.625;
        const h = round ? w : (s.lengthMm * k) / 0.4375;
        const p = new THREE.Vector3(...s.positionMm)
          .add(n.clone().multiplyScalar(2 + (i % 5) * 0.2))
          .add(along.clone().multiplyScalar(round ? 0 : 0.25 * h));
        return (
          <mesh key={s.id} position={p} quaternion={q} renderOrder={2}>
            <planeGeometry args={[w, h]} />
            <meshStandardMaterial
              map={round ? roundDropTexture() : dropTexture(i)}
              transparent
              alphaTest={0.05}
              opacity={s.reviewed ? 1 : 0.45}
              roughness={0.35}
              side={THREE.DoubleSide}
              depthWrite={false}
              polygonOffset
              polygonOffsetFactor={-2}
            />
          </mesh>
        );
      })}
    </>
  );
}

/** Стены по контуру пола (комната из скана): плоскости смотрят в комнату, поэтому ближние к камере не видны —
 *  как у ящика BackSide в прямоугольной комнате. Рёбра — по верху, низу и углам, плинтус — вдоль каждой стены. */
function ContourWalls({ poly, h }: { poly: P2[]; h: number }) {
  const edges = useMemo(() => {
    const pts: number[] = [];
    for (const [[x0, z0], [x1, z1]] of wallSegments(poly)) pts.push(x0, 0, z0, x1, 0, z1, x0, h, z0, x1, h, z1, x0, 0, z0, x0, h, z0);
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
    return g;
  }, [poly, h]);
  // обход по часовой на плане (z вниз) или против: внутренняя нормаль зависит от знака площади
  const area = poly.reduce((s, [x0, z0], i) => s + x0 * poly[(i + 1) % poly.length][1] - poly[(i + 1) % poly.length][0] * z0, 0);
  return (
    <>
      {wallSegments(poly).map(([[x0, z0], [x1, z1]], i) => {
        const len = Math.hypot(x1 - x0, z1 - z0);
        // плоскость смотрит вдоль +z своей системы; поворачиваем её нормаль внутрь комнаты
        const nx = (area > 0 ? -1 : 1) * (z1 - z0);
        const nz = (area > 0 ? 1 : -1) * (x1 - x0);
        const rot = Math.atan2(nx, nz);
        return (
          <group key={i}>
            <mesh position={[(x0 + x1) / 2, h / 2, (z0 + z1) / 2]} rotation={[0, rot, 0]}>
              <planeGeometry args={[len, h]} />
              <meshStandardMaterial color={C.wall} transparent opacity={0.55} />
            </mesh>
            <mesh position={[(x0 + x1) / 2 + (nx / len) * 9, 40, (z0 + z1) / 2 + (nz / len) * 9]} rotation={[0, rot, 0]}>
              <boxGeometry args={[len, 80, 18]} />
              <meshStandardMaterial color={C.nosing} />
            </mesh>
          </group>
        );
      })}
      <lineSegments geometry={edges}>
        <lineBasicMaterial color={C.edge} />
      </lineSegments>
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

const NONE: string[] = [];

/**
 * primitives=false — режим скана: стены, пол и мебель даёт скан, остаются зоны и пятна.
 * hidden — предметы, которые сейчас показывает сценарий (SimLayer): в комнате их нет, чтобы не двоились.
 */
function RoomBody({ c, primitives = true, hidden = NONE }: { c: Case; primitives?: boolean; hidden?: string[] }) {
  const { width: w, height: h, depth: d } = c.roomMm;
  const poly = useMemo(() => (c.floorMm ? floorPolygon(c) : null), [c]);
  return (
    <group>
      {primitives && <Floor c={c} />}
      <FloorGrid w={w} d={d} faint={primitives && !!c.scene.floor} poly={poly} />
      {primitives && poly && <ContourWalls poly={poly} h={h} />}
      {primitives && !poly && (
        <mesh position={[w / 2, h / 2, d / 2]}>
          <boxGeometry args={[w, h, d]} />
          <meshStandardMaterial color={C.wall} side={THREE.BackSide} transparent opacity={0.55} />
          <Edges color={C.edge} />
        </mesh>
      )}
      {primitives && !poly && <Baseboards w={w} d={d} />}
      <ScaleL w={w} d={d} />
      {primitives && c.furniture.filter((f) => !hidden.includes(f.id)).map((f) => {
        if (f.model) return <FurnitureModel key={f.id} c={c} f={f} />;
        const size = f.maxMm.map((v, i) => v - f.minMm[i]) as [number, number, number];
        const center = f.maxMm.map((v, i) => (v + f.minMm[i]) / 2) as [number, number, number];
        // тонкие рамы (окно, дверь) — только контур, чтобы не закрывать комнату
        const frame = Math.min(...size) < 120;
        return (
          <mesh key={f.id} position={center} rotation={[0, ((f.yawDeg ?? 0) * Math.PI) / 180, 0]} castShadow={!frame}>
            <boxGeometry args={size} />
            <meshStandardMaterial color={f.color ?? C.furniture} transparent opacity={frame ? 0.08 : 0.85} depthWrite={!frame} />
            <Edges color={C.furnitureEdge} />
          </mesh>
        );
      })}
      {/* предметы рисуются и в режиме скана: на скане их может не быть или они мелкие */}
      {c.objects.filter((o) => !hidden.includes(o.id)).map((o) => <ItemModel key={o.id} o={o} />)}
      <Zones c={c} roomArea={w * d} />
      <Stains c={c} />
    </group>
  );
}

/** Не перерисовывается на каждом кадре плеера: зависит только от своих данных. */
export const Room = memo(RoomBody);
