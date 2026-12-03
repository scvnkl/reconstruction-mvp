// Метки улик: таблички с номерами. Наведение — обводка и подпись, клик — select(id) в общий store.
import { memo } from "react";
import { Html, Outlines } from "@react-three/drei";
import { sceneIdOf, useScene } from "../state/scene";
import type { EvidenceMarker } from "./caseGeometry.ts";
import { C } from "./palette";

const KIND: Record<EvidenceMarker["kind"], string> = { pattern: "следы крови", item: "предмет", sample: "образец" };

function MarkersBody({ markers }: { markers: EvidenceMarker[] }) {
  const hovered = useScene((s) => s.hoveredId);
  const selected = useScene((s) => sceneIdOf(s.selectedId));
  const { hover, select } = useScene.getState();
  return (
    <>
      {markers.map((m, i) => {
        // метки в одной точке (предмет и образец с него) раздвигаются, чтобы номера не накладывались
        const twins = markers.slice(0, i).filter((o) => Math.hypot(o.positionMm[0] - m.positionMm[0], o.positionMm[1] - m.positionMm[1], o.positionMm[2] - m.positionMm[2]) < 50).length;
        const on = hovered === m.id || selected === m.id;
        // табличка стоит над точкой: у предмета на полу — на 250 мм выше
        const [x, y, z] = m.positionMm;
        const lift = m.kind === "pattern" ? 0 : 250;
        return (
          <group key={m.id} position={[x, y + lift, z]}>
            <mesh
              onPointerOver={(e) => (e.stopPropagation(), hover(m.id))}
              onPointerOut={() => hover(null)}
              onClick={(e) => (e.stopPropagation(), select(m.id))}
            >
              <octahedronGeometry args={[70, 0]} />
              <meshStandardMaterial color={C.marker} emissive={C.scan} emissiveIntensity={on ? 0.9 : 0.35} />
              {on && <Outlines screenspace thickness={3} color={C.text} />}
            </mesh>
            <Html position={[0, 140 + twins * 230, 0]} center className={on ? "scene-tag on" : "scene-tag"} zIndexRange={[20, 0]}>
              <button
                type="button"
                data-marker={m.id}
                onClick={() => select(m.id)}
                onMouseEnter={() => hover(m.id)}
                onMouseLeave={() => hover(null)}
                aria-label={`${m.number}. ${m.label}`}
              >
                {m.number}
              </button>
              {on && (
                <span className="scene-tag-text">
                  {m.label}
                  <small>{KIND[m.kind]}</small>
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
