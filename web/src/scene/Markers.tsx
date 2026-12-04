// Метки улик — как на месте осмотра: жёлтая «палатка» с номером у следа на полу, жёлтая табличка у следа на стене
// или на мебели. Номера те же, что на схеме места происшествия и на схеме связей. Наведение — обводка и подпись,
// клик — select(id) в общий store.
import { memo } from "react";
import { Html, Outlines } from "@react-three/drei";
import { inspect } from "../app/navigate";
import { sceneIdOf, useScene } from "../state/scene";
import type { EvidenceMarker } from "./caseGeometry.ts";
import { C } from "./palette";

/** Палатка: треугольная призма (сечение — равносторонний треугольник), мм. */
const TENT_R = 80;
const TENT_LEN = 150;
/** Табличка на стене или мебели — кубик, видный с любой стороны, мм. */
const PLATE = 110;
/** Ниже этой высоты след считается следом на полу, мм. */
const FLOOR_MM = 60;

const KIND: Record<EvidenceMarker["kind"], string> = { pattern: "следы крови", item: "предмет", sample: "образец" };

function MarkersBody({ markers, active = true, onPlan }: { markers: EvidenceMarker[]; active?: boolean; onPlan?: (id: string) => void }) {
  const hovered = useScene((s) => s.hoveredId);
  const selected = useScene((s) => sceneIdOf(s.selectedId));
  const { hover } = useScene.getState();
  return (
    <>
      {markers.map((m, i) => {
        // метки в одной точке на полу (предмет и проба с него) встают рядом по горизонтали — как на плане:
        // в кадре сверху при переходе «План → 3D» номера стоят там же и не закрывают друг друга
        const twins = markers.slice(0, i).filter((o) => Math.hypot(o.positionMm[0] - m.positionMm[0], o.positionMm[2] - m.positionMm[2]) < 60).length;
        const on = hovered === m.id || selected === m.id;
        // табличка стоит над точкой: у предмета на полу — на 250 мм выше
        const [x, y, z] = m.positionMm;
        // след на полу — палатка стоит на полу; на стене или на мебели — табличка, у предмета чуть выше него
        const floor = y < FLOOR_MM;
        const lift = floor || m.kind === "pattern" ? 0 : 250;
        return (
          <group key={m.id} position={[x, floor ? 0 : y + lift, z]}>
            <mesh
              position={[0, floor ? TENT_R / 2 : 0, 0]}
              rotation={floor ? [0, 0, Math.PI / 2] : [0, 0, 0]}
              onPointerOver={(e) => (e.stopPropagation(), hover(m.id))}
              onPointerOut={() => hover(null)}
              onClick={(e) => (e.stopPropagation(), inspect(m.id))}
            >
              {floor ? <cylinderGeometry args={[TENT_R, TENT_R, TENT_LEN, 3, 1, false, Math.PI / 2]} /> : <boxGeometry args={[PLATE, PLATE, PLATE]} />}
              <meshStandardMaterial color={C.marker} emissive={C.marker} emissiveIntensity={on ? 0.45 : 0.18} roughness={0.55} />
              {on && <Outlines screenspace thickness={3} color={C.text} />}
            </mesh>
            <Html
              position={[0, (floor ? TENT_R * 1.5 : PLATE) + 90, 0]}
              center
              className={on ? "scene-tag on" : "scene-tag"}
              style={twins ? { marginLeft: twins * 28 } : undefined}
              zIndexRange={on ? [40, 21] : [20, 0]}
            >
              <button
                type="button"
                data-marker={m.id}
                onClick={() => inspect(m.id)}
                onMouseEnter={() => hover(m.id)}
                onMouseLeave={() => hover(null)}
                aria-label={`${m.number}. ${m.label}`}
                aria-pressed={selected === m.id}
                // тот же выбранный номер, что на плане: переход «План → 3D» переносит его на место
                style={active && selected === m.id ? ({ viewTransitionName: "nit-picked" } as React.CSSProperties) : undefined}
              >
                {m.number}
              </button>
              {on && (
                <span className="scene-tag-text">
                  {m.label}
                  <small>{KIND[m.kind]}</small>
                  {onPlan && selected === m.id && (
                    <button type="button" className="scene-tag-act" onClick={() => onPlan(m.id)} data-testid="tag-show-plan">
                      Показать на плане
                    </button>
                  )}
                </span>
              )}
            </Html>
          </group>
        );
      })}
    </>
  );
}

/** Не перерисовывается на каждом кадре плеера: зависит только от своих данных. */
export const Markers = memo(MarkersBody);
