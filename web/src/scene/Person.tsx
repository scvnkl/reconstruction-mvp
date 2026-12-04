// Фигурка человека из примитивов: таз, торс, голова, руки и ноги на шарнирах.
// Поза — суставная (body.ts): стоит, идёт, сидит, лежит, падает, бьёт; реконструкция версии задаёт её сама.
// При ходьбе ноги и руки качаются по пройденному пути (не по времени): походка одинакова на любой скорости.
// Вид знания читается по фигуре: наблюдение — сплошная, предположение и показания — полупрозрачные,
// версия — светлый призрак сквозь стены.
import { Html } from "@react-three/drei";
import type { ReactNode } from "react";
import { useScene } from "../state/scene";
import { C } from "./palette";
import { type BodyPose, FOREARM, HEAD, HIP_X, NECK_Y, SHIN, SHOULDER, SOLE, THIGH, UPPER_ARM, ankleOf, bodyPoints, figurePose } from "./body.ts";
import type { Figure } from "./people.ts";

/** Длина предмета в руке (штатив, прут), мм. */
export const WEAPON_MM = 560;

const KIND_LABEL: Record<Figure["kind"], string> = {
  observed: "наблюдение",
  assumed: "предположение",
  stated: "со слов",
  version: "версия",
};

interface Look {
  top: string;
  legs: string;
  skin: string;
  opacity: number;
  /** Призрак версии виден сквозь стены и мебель. */
  xray: boolean;
}

function lookOf(f: Figure, color: string): Look {
  switch (f.kind) {
    case "observed":
      return { top: color, legs: C.trousers, skin: C.skin, opacity: 1, xray: false };
    case "assumed":
      return { top: color, legs: C.trousers, skin: C.skin, opacity: 0.5, xray: false };
    case "stated":
      return { top: C.stated, legs: C.stated, skin: C.stated, opacity: 0.42, xray: false };
    case "version":
      return { top: C.ghost, legs: C.ghost, skin: C.ghost, opacity: 0.45, xray: true };
  }
}

function Part({ children, color, look, position, rotation, scale }: {
  children: ReactNode;
  color: string;
  look: Look;
  position?: [number, number, number];
  rotation?: [number, number, number];
  scale?: [number, number, number];
}) {
  const solid = look.opacity >= 1;
  return (
    <mesh position={position} rotation={rotation} scale={scale} renderOrder={look.xray ? 10 : 0}>
      {children}
      <meshStandardMaterial
        color={color}
        roughness={0.8}
        transparent={!solid}
        opacity={look.opacity}
        depthWrite={solid}
        depthTest={!look.xray}
      />
    </mesh>
  );
}

/** Нога от тазобедренного сустава: бедро и голень с коленом. hip — угол в суставе (минус — вперёд), knee — сгиб колена. */
function Leg({ x, hip, knee, ankle, look }: { x: number; hip: number; knee: number; ankle: number; look: Look }) {
  return (
    <group position={[x, 0, 0]} rotation={[hip, 0, 0]}>
      <Part color={look.legs} look={look} position={[0, -THIGH / 2, 0]}>
        <capsuleGeometry args={[68, 330, 4, 10]} />
      </Part>
      <group position={[0, -THIGH, 0]} rotation={[knee, 0, 0]}>
        <Part color={look.legs} look={look} position={[0, -215, 0]}>
          <capsuleGeometry args={[55, 330, 4, 10]} />
        </Part>
        <group position={[0, -SHIN, 0]} rotation={[ankle, 0, 0]}>
          <Part color={look.legs === C.trousers ? C.plastic : look.legs} look={look} position={[0, 0, 55]}>
            <boxGeometry args={[95, SOLE * 2, 240]} />
          </Part>
        </group>
      </group>
    </group>
  );
}

/** Рука от плеча: swing — мах вперёд (минус) и назад, spread — в сторону, elbow — сгиб локтя. */
function Arm({ x, swing, elbow, spread, look, weapon = false }: { x: number; swing: number; elbow: number; spread: number; look: Look; weapon?: boolean }) {
  return (
    <group position={[x, SHOULDER[1], 0]} rotation={[swing, 0, spread]}>
      <Part color={look.top} look={look} position={[0, -150, 0]}>
        <capsuleGeometry args={[46, 220, 4, 8]} />
      </Part>
      <group position={[0, -UPPER_ARM, 0]} rotation={[elbow, 0, 0]}>
        <Part color={look.top} look={look} position={[0, -130, 0]}>
          <capsuleGeometry args={[40, 190, 4, 8]} />
        </Part>
        <Part color={look.skin} look={look} position={[0, -FOREARM, 0]}>
          <sphereGeometry args={[42, 10, 8]} />
        </Part>
        {weapon && (
          // металлический стержень в кулаке, продолжает предплечье
          <Part color={C.metal} look={look} position={[0, -FOREARM - WEAPON_MM / 2, 0]}>
            <cylinderGeometry args={[12, 12, WEAPON_MM, 8]} />
          </Part>
        )}
      </group>
    </group>
  );
}

/** Тело по суставной позе: корень — тазобедренный сустав, лицо к +z. */
function Body({ look, p, weapon = false }: { look: Look; p: BodyPose; weapon?: boolean }) {
  const j = p.j;
  return (
    <group position={p.root} rotation={[p.pitch, 0, p.roll]}>
      <group rotation={[0, p.twist, 0]}>
        <Leg x={-HIP_X} hip={j.hipL} knee={j.kneeL} ankle={ankleOf(p, j.hipL, j.kneeL)} look={look} />
        <Leg x={HIP_X} hip={j.hipR} knee={j.kneeR} ankle={ankleOf(p, j.hipR, j.kneeR)} look={look} />
        <group rotation={[j.lean, 0, 0]}>
          <Part color={look.legs} look={look} position={[0, 50, 0]} scale={[1.45, 1, 0.9]}>
            <capsuleGeometry args={[110, 60, 4, 12]} />
          </Part>
          <Part color={look.top} look={look} position={[0, 300, 0]} scale={[1.6, 1, 0.95]}>
            <capsuleGeometry args={[118, 300, 4, 14]} />
          </Part>
          <group position={[0, NECK_Y, 0]} rotation={[j.neck, 0, 0]}>
            <Part color={look.skin} look={look}>
              <cylinderGeometry args={[42, 48, 90, 10]} />
            </Part>
            <Part color={look.skin} look={look} position={HEAD} scale={[1, 1.18, 1.05]}>
              <sphereGeometry args={[100, 18, 14]} />
            </Part>
            {/* волосы — чтобы было видно, куда смотрит лицо */}
            <Part color={look.opacity < 1 ? look.skin : C.trousers} look={look} position={[0, HEAD[1] + 40, -22]} scale={[1.04, 1, 1]}>
              <sphereGeometry args={[100, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.55]} />
            </Part>
          </group>
          <Arm x={-SHOULDER[0]} swing={j.armL} elbow={j.elbowL} spread={j.spreadL} look={look} />
          <Arm x={SHOULDER[0]} swing={j.armR} elbow={j.elbowR} spread={j.spreadR} look={look} weapon={weapon} />
        </group>
      </group>
    </group>
  );
}

export function Person({ f, color, showLabel = true }: { f: Figure; color: string; showLabel?: boolean }) {
  const select = useScene.getState().select;
  const look = lookOf(f, color);
  const [x, y, z] = f.positionMm;
  const p = figurePose(f);
  // подпись — над головой, где бы голова ни была (стоит, падает, лежит)
  const head = bodyPoints(p).find((b) => b.name === "head")!.p;
  const labelY = Math.max(head[1] + 260, 420);
  const figure = <Body look={look} p={p} weapon={f.weapon} />;

  const ring = f.kind === "observed" ? 1 : 0.45;
  return (
    <group position={[x, y, z]} userData={{ figure: f.key }}>
      <group
        rotation={[0, f.heading, 0]}
        onClick={(e) => {
          e.stopPropagation();
          if (f.objectId) select(f.objectId);
        }}
      >
        {figure}
      </group>
      {f.pose !== "lying" && (
        <mesh position={[0, 6, 0]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={look.xray ? 10 : 0}>
          <ringGeometry args={[230, 270, f.kind === "observed" ? 40 : 10]} />
          <meshBasicMaterial color={f.kind === "stated" ? C.stated : f.kind === "version" ? C.ghost : color} transparent opacity={ring} depthTest={!look.xray} />
        </mesh>
      )}
      {showLabel && (
        <Html position={[0, labelY, 0]} zIndexRange={[15, 0]}>
          <div className={`scene-label person kind-${f.kind}`} data-figure={f.key} title={f.note || undefined}>
            {f.title}
            <small>
              {KIND_LABEL[f.kind]}
              {f.note && f.note.length <= 32 ? ` · ${f.note}` : ""}
            </small>
          </div>
        </Html>
      )}
    </group>
  );
}
