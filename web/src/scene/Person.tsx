// Фигурка человека из примитивов: таз, торс, голова, руки и ноги на шарнирах.
// Поза — стоит, сидит, лежит; при ходьбе ноги и руки качаются по пройденному пути (не по времени),
// поэтому походка выглядит одинаково на любой скорости перемотки.
// Вид знания читается по фигуре: наблюдение — сплошная, предположение и показания — полупрозрачные,
// версия — светлый призрак сквозь стены.
import { Html } from "@react-three/drei";
import type { ReactNode } from "react";
import { useScene } from "../state/scene";
import { C } from "./palette";
import type { Figure } from "./people.ts";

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

/** Нога: бедро и голень с коленом. hip — угол в тазобедренном суставе (минус — вперёд), knee — сгиб колена. */
function Leg({ x, hip, knee, look }: { x: number; hip: number; knee: number; look: Look }) {
  return (
    <group position={[x, 900, 0]} rotation={[hip, 0, 0]}>
      <Part color={look.legs} look={look} position={[0, -225, 0]}>
        <capsuleGeometry args={[68, 330, 4, 10]} />
      </Part>
      <group position={[0, -450, 0]} rotation={[knee, 0, 0]}>
        <Part color={look.legs} look={look} position={[0, -215, 0]}>
          <capsuleGeometry args={[55, 330, 4, 10]} />
        </Part>
        <Part color={look.legs === C.trousers ? C.plastic : look.legs} look={look} position={[0, -435, 55]}>
          <boxGeometry args={[95, 60, 240]} />
        </Part>
      </group>
    </group>
  );
}

/** Рука: плечо и предплечье. swing — мах вперёд (минус) и назад, elbow — сгиб локтя. */
function Arm({ x, swing, elbow, spread, look }: { x: number; swing: number; elbow: number; spread: number; look: Look }) {
  return (
    <group position={[x, 1410, 0]} rotation={[swing, 0, spread]}>
      <Part color={look.top} look={look} position={[0, -150, 0]}>
        <capsuleGeometry args={[46, 220, 4, 8]} />
      </Part>
      <group position={[0, -300, 0]} rotation={[elbow, 0, 0]}>
        <Part color={look.top} look={look} position={[0, -130, 0]}>
          <capsuleGeometry args={[40, 190, 4, 8]} />
        </Part>
        <Part color={look.skin} look={look} position={[0, -285, 0]}>
          <sphereGeometry args={[42, 10, 8]} />
        </Part>
      </group>
    </group>
  );
}

/** Тело в стойке: ступни в начале координат, лицо к +z. */
function Body({ look, hipL, hipR, kneeL, kneeR, armL, armR, elbow, lean }: {
  look: Look;
  hipL: number;
  hipR: number;
  kneeL: number;
  kneeR: number;
  armL: number;
  armR: number;
  elbow: number;
  lean: number;
}) {
  return (
    <>
      <Leg x={-100} hip={hipL} knee={kneeL} look={look} />
      <Leg x={100} hip={hipR} knee={kneeR} look={look} />
      <group position={[0, 900, 0]} rotation={[lean, 0, 0]}>
        <Part color={look.legs} look={look} position={[0, 50, 0]} scale={[1.45, 1, 0.9]}>
          <capsuleGeometry args={[110, 60, 4, 12]} />
        </Part>
        <Part color={look.top} look={look} position={[0, 300, 0]} scale={[1.6, 1, 0.95]}>
          <capsuleGeometry args={[118, 300, 4, 14]} />
        </Part>
        <Part color={look.skin} look={look} position={[0, 610, 0]}>
          <cylinderGeometry args={[42, 48, 90, 10]} />
        </Part>
        <Part color={look.skin} look={look} position={[0, 750, 8]} scale={[1, 1.18, 1.05]}>
          <sphereGeometry args={[100, 18, 14]} />
        </Part>
        {/* волосы — чтобы было видно, куда смотрит лицо */}
        <Part color={look.opacity < 1 ? look.skin : C.trousers} look={look} position={[0, 790, -22]} scale={[1.04, 1, 1]}>
          <sphereGeometry args={[100, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.55]} />
        </Part>
        <group position={[0, -900, 0]}>
          <Arm x={-235} swing={armL} elbow={elbow} spread={-0.06} look={look} />
          <Arm x={235} swing={armR} elbow={elbow} spread={0.06} look={look} />
        </group>
      </group>
    </>
  );
}

export function Person({ f, color, showLabel = true }: { f: Figure; color: string; showLabel?: boolean }) {
  const select = useScene.getState().select;
  const look = lookOf(f, color);
  const [x, y, z] = f.positionMm;
  // шаг 700 мм — полпериода махов
  const ph = (f.strideMm / 700) * Math.PI;
  const s = f.walking ? Math.sin(ph) : 0;
  const lift = f.walking ? Math.max(0, Math.cos(ph)) : 0;
  const liftR = f.walking ? Math.max(0, -Math.cos(ph)) : 0;

  let figure: ReactNode;
  let labelY = 1900;
  if (f.pose === "sitting" && f.onFloor) {
    // сидит на полу: таз у пола, ноги вытянуты вперёд, руки упираются сзади
    figure = (
      <group position={[0, -830, 0]}>
        <Body look={look} hipL={-1.5} hipR={-1.4} kneeL={0.1} kneeR={0.25} armL={0.5} armR={0.45} elbow={0} lean={-0.15} />
      </group>
    );
    labelY = 1000;
  } else if (f.pose === "sitting") {
    // таз на сиденье: тело опущено так, что тазобедренный сустав на 70 мм выше точки опоры
    figure = (
      <group position={[0, -830, 0]}>
        <Body look={look} hipL={-1.5} hipR={-1.45} kneeL={1.45} kneeR={1.4} armL={-0.75} armR={-0.7} elbow={-0.6} lean={0.08} />
      </group>
    );
    labelY = 1150;
  } else if (f.pose === "lying") {
    // лежит на спине: голова по направлению heading, таз в точке опоры, тело на 110 мм над полом
    figure = (
      <group position={[0, 110, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <group rotation={[0, Math.PI, 0]}>
          <group position={[0, -900, 0]}>
            <Body look={look} hipL={0.12} hipR={-0.08} kneeL={0.25} kneeR={0.1} armL={0.1} armR={-0.25} elbow={-0.3} lean={0} />
          </group>
        </group>
      </group>
    );
    labelY = 500;
  } else {
    figure = (
      <Body
        look={look}
        hipL={-0.42 * s}
        hipR={0.42 * s}
        kneeL={0.7 * lift}
        kneeR={0.7 * liftR}
        armL={0.35 * s}
        armR={-0.35 * s}
        elbow={f.walking ? -0.25 : -0.1}
        lean={f.walking ? 0.06 : 0}
      />
    );
  }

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
          <div className={`scene-label person kind-${f.kind}`} data-figure={f.key}>
            {f.title}
            <small>
              {KIND_LABEL[f.kind]}
              {f.note ? ` · ${f.note}` : ""}
            </small>
          </div>
        </Html>
      )}
    </group>
  );
}
