// Метки улик — как на месте осмотра. На полу и на ровном верху мебели — жёлтый треугольный домик, на стене и на боку
// мебели — жёлтая наклейка, развёрнутая лицом в комнату (evidenceSupport.ts). Вид наклейки — по стандарту региона
// из шапки: РФ — со стрелкой-указателем, США — простая самоклеящаяся, ЕС — с масштабной полоской, Китай — простая,
// а у домика — угловая шкала на полу. Номера те же, что на плане, на схеме связей и в отчёте. Наведение — обводка
// и подпись, клик — select(id) в общий store.
import { memo, useMemo } from "react";
import { Html, Outlines } from "@react-three/drei";
import { REGION_INFO } from "../app/regions.ts";
import { inspect } from "../app/navigate";
import { usePrefs } from "../state/prefs.ts";
import { sceneIdOf, useScene } from "../state/scene";
import type { Case } from "../types/generated";
import type { EvidenceMarker } from "./caseGeometry.ts";
import { markerPlace, markerShape, type MarkerPlace } from "./evidenceSupport.ts";
import { C } from "./palette";

/** Домик: треугольная призма (сечение — равносторонний треугольник), мм. */
const TENT_R = 80;
const TENT_LEN = 150;
/** Наклейка: сторона, толщина и зазор от стены, мм. */
const STICKER = 120;
const STICKER_T = 4;
const STICKER_GAP = 3;
/** Наклейка со стрелкой висит над точкой: стрелка указывает на сам след. */
const ARROW = 70;
/** Домик у предмета ставят рядом, а не на него. */
const BESIDE = 150;

const KIND: Record<EvidenceMarker["kind"], string> = { pattern: "следы крови", item: "предмет", sample: "образец" };

type Style = (typeof REGION_INFO)[keyof typeof REGION_INFO]["style"];

function Scale({ length, width, along }: { length: number; width: number; along: "x" | "z" }) {
  // чёрно-белые деления по 20 мм, как на масштабной линейке криминалиста
  const n = Math.round(length / 20);
  return (
    <>
      {Array.from({ length: n }, (_, i) => {
        const at = -length / 2 + 10 + i * 20;
        return (
          <mesh key={i} position={along === "x" ? [at, 0, 0] : [0, 0, at]}>
            <boxGeometry args={along === "x" ? [20, 2, width] : [width, 2, 20]} />
            <meshStandardMaterial color={i % 2 ? C.scaleLight : C.scaleDark} roughness={0.8} />
          </mesh>
        );
      })}
    </>
  );
}

function Tent({ on, style, events }: { on: boolean; style: Style; events: object }) {
  return (
    <>
      <mesh position={[0, TENT_R / 2, 0]} rotation={[0, 0, Math.PI / 2]} {...events}>
        <cylinderGeometry args={[TENT_R, TENT_R, TENT_LEN, 3, 1, false, Math.PI / 2]} />
        <meshStandardMaterial color={C.marker} emissive={C.marker} emissiveIntensity={on ? 0.45 : 0.18} roughness={0.55} />
        {on && <Outlines screenspace thickness={3} color={C.text} />}
      </mesh>
      {style === "cn" && (
        // табличка «人» в Китае — с угловой шкалой у основания
        <group position={[0, 1, TENT_R + 40]}>
          <group position={[0, 0, 0]}>
            <Scale length={200} width={18} along="x" />
          </group>
          <group position={[-100 + 9, 0, -100 + 9 + 10]}>
            <Scale length={200} width={18} along="z" />
          </group>
        </group>
      )}
    </>
  );
}

function Sticker({ on, style, place, events }: { on: boolean; style: Style; place: MarkerPlace; events: object }) {
  const [nx, nz] = place.normal ?? [0, 1];
  const turn = Math.atan2(nx, nz);
  const lift = style === "ru" ? ARROW + STICKER / 2 : 0;
  return (
    <group rotation={[0, turn, 0]}>
      <mesh position={[0, lift, STICKER_GAP + STICKER_T / 2]} {...events}>
        <boxGeometry args={[STICKER, STICKER, STICKER_T]} />
        <meshStandardMaterial color={C.marker} emissive={C.marker} emissiveIntensity={on ? 0.45 : 0.18} roughness={0.55} />
        {on && <Outlines screenspace thickness={3} color={C.text} />}
      </mesh>
      {style === "ru" && (
        // стрелка-указатель: остриём к следу
        <mesh position={[0, ARROW / 2, STICKER_GAP + STICKER_T / 2]} rotation={[0, 0, Math.PI]}>
          <coneGeometry args={[ARROW * 0.42, ARROW, 3]} />
          <meshStandardMaterial color={C.scaleDark} roughness={0.7} />
        </mesh>
      )}
      {style === "eu" && (
        <group position={[0, -STICKER / 2 - 14, STICKER_GAP + STICKER_T / 2]} rotation={[Math.PI / 2, 0, 0]}>
          <Scale length={STICKER} width={16} along="x" />
        </group>
      )}
    </group>
  );
}

function MarkersBody({ c, markers, active = true, onPlan }: { c: Case; markers: EvidenceMarker[]; active?: boolean; onPlan?: (id: string) => void }) {
  const hovered = useScene((s) => s.hoveredId);
  const selected = useScene((s) => sceneIdOf(s.selectedId));
  const style = REGION_INFO[usePrefs((s) => s.region)].style;
  const { hover } = useScene.getState();
  const places = useMemo(() => markers.map((m) => markerPlace(c, m.positionMm)), [c, markers]);
  return (
    <>
      {markers.map((m, i) => {
        // метки в одной точке (предмет и проба с него) встают рядом по горизонтали — как на плане:
        // в кадре сверху при переходе «План → 3D» номера стоят там же и не закрывают друг друга
        const twins = markers.slice(0, i).filter((o) => Math.hypot(o.positionMm[0] - m.positionMm[0], o.positionMm[2] - m.positionMm[2]) < 60).length;
        const on = hovered === m.id || selected === m.id;
        const place = places[i];
        const shape = markerShape(place.support);
        const [x, y, z] = m.positionMm;
        const events = {
          onPointerOver: (e: { stopPropagation: () => void }) => (e.stopPropagation(), hover(m.id)),
          onPointerOut: () => hover(null),
          onClick: (e: { stopPropagation: () => void }) => (e.stopPropagation(), inspect(m.id)),
        };
        // домик стоит на полу или на верху мебели рядом с предметом, наклейка — на самой точке;
        // номер висит над самой точкой — там же, где он на плане
        const dx = shape === "tent" ? (m.kind === "pattern" ? 0 : BESIDE) + twins * 170 : 0;
        const pos: [number, number, number] = shape === "tent" ? [x, place.baseMm, z] : [x, y, z];
        const top = shape === "tent" ? TENT_R * 1.5 : style === "ru" ? ARROW + STICKER : STICKER / 2;
        return (
          <group key={m.id} position={pos} userData={{ marker: m.id, shape, support: place.support }}>
            {shape === "tent" ? (
              <group position={[dx, 0, 0]}>
                <Tent on={on} style={style} events={events} />
              </group>
            ) : (
              <Sticker on={on} style={style} place={place} events={events} />
            )}
            <Html
              position={[0, top + 90, 0]}
              center
              className={on ? "scene-tag on" : "scene-tag"}
              style={twins ? { marginLeft: twins * 28 } : undefined}
              zIndexRange={on ? [40, 21] : [20, 0]}
            >
              <button
                type="button"
                data-marker={m.id}
                data-shape={shape}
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
