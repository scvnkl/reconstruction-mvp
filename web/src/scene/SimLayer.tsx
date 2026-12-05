// Сценарий с предметами в 3D (задание 23): предмет движется по траектории, которую посчитал сервер (backend/simulate.py),
// в момент плеера. Модель та же, что в комнате: её переносят из исходного положения в положение шага целиком —
// сдвиг, поворот вокруг вертикали и наклон (порядок YXZ, как в three.js и в SimPose). Пока сценарий показан,
// исходная модель в комнате скрыта (Room hidden), а на её месте — бледный контур: видно, откуда предмет ушёл.
import { memo } from "react";
import * as THREE from "three";
import { Edges } from "@react-three/drei";
import { useScene } from "../state/scene";
import type { Case, SimulationResult } from "../types/generated";
import { FurnitureModel, ItemModel } from "./models";
import { C } from "./palette";
import { movedIds, poseAt, startPose, stepsOf } from "./simPose.ts";

const deg = Math.PI / 180;
type V3 = [number, number, number];

function Posed({ at, euler, origin, back, children }: { at: V3; euler: THREE.Euler; origin: V3; back: number; children: React.ReactNode }) {
  return (
    <group position={at} rotation={euler}>
      <group rotation={[0, -back, 0]}>
        <group position={[-origin[0], -origin[1], -origin[2]]}>{children}</group>
      </group>
    </group>
  );
}

function SimLayerBody({ c, result }: { c: Case; result: SimulationResult }) {
  const t = useScene((s) => s.t);
  return (
    <group userData={{ sim: result.scenarioId }}>
      {movedIds(result).map((id) => {
        const p = poseAt(result.steps, id, t);
        const p0 = startPose(result.steps, id);
        const first = stepsOf(result.steps, id)[0];
        if (!p || !p0 || !first) return null;
        const euler = new THREE.Euler(p.pitchDeg * deg, p.yawDeg * deg, p.rollDeg * deg, "YXZ");
        const [sx, sy, sz] = first.sizeMm;
        const f = c.furniture.find((x) => x.id === id);
        const o = c.objects.find((x) => x.id === id);
        // где предмет стоял: контур исходного ящика
        const ghost = (
          <mesh position={p0.centerMm} rotation={[0, p0.yawDeg * deg, 0]}>
            <boxGeometry args={first.sizeMm} />
            <meshBasicMaterial transparent opacity={0} depthWrite={false} />
            <Edges color={C.marker} />
          </mesh>
        );
        if (f) {
          const origin: V3 = [(f.minMm[0] + f.maxMm[0]) / 2, (f.minMm[1] + f.maxMm[1]) / 2, (f.minMm[2] + f.maxMm[2]) / 2];
          return (
            <group key={id} userData={{ simObject: id }}>
              {ghost}
              <Posed at={p.centerMm} euler={euler} origin={origin} back={(f.yawDeg ?? 0) * deg}>
                {f.model ? (
                  <FurnitureModel c={c} f={f} />
                ) : (
                  <mesh position={origin} rotation={[0, (f.yawDeg ?? 0) * deg, 0]}>
                    <boxGeometry args={[f.maxMm[0] - f.minMm[0], f.maxMm[1] - f.minMm[1], f.maxMm[2] - f.minMm[2]]} />
                    <meshStandardMaterial color={f.color ?? C.furniture} />
                    <Edges color={C.furnitureEdge} />
                  </mesh>
                )}
              </Posed>
            </group>
          );
        }
        if (o?.pointMm) {
          const [x, y, z] = o.pointMm;
          const origin: V3 = [x, y + sy / 2, z];
          return (
            <group key={id} userData={{ simObject: id }}>
              <Posed at={p.centerMm} euler={euler} origin={origin} back={0}>
                {o.model && o.model !== "ladder" ? (
                  <ItemModel o={o} />
                ) : (
                  <mesh position={origin}>
                    <boxGeometry args={[sx, sy, sz]} />
                    <meshStandardMaterial color={C.marker} emissive={C.marker} emissiveIntensity={0.2} />
                  </mesh>
                )}
              </Posed>
            </group>
          );
        }
        return null;
      })}
    </group>
  );
}

/** Перерисовывается по моменту плеера; комната (Room) при этом не трогается. */
export const SimLayer = memo(SimLayerBody);
