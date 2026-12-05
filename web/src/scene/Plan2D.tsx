// Запасной режим без WebGL: план комнаты сверху (SVG). Клики и источники работают так же, как в 3D.
import { inspect } from "../app/navigate";
import { sceneIdOf, useScene } from "../state/scene";
import type { Case } from "../types/generated";
import type { EvidenceMarker } from "./caseGeometry.ts";
import { floorPolygon, svgTurn } from "./footprint.ts";
import { C } from "./palette";
import { type Figure, personColor } from "./people.ts";

const KIND: Record<Figure["kind"], string> = { observed: "", assumed: " (предположение)", stated: " (со слов)", version: "" };

export function Plan2D({ c, markers, figures }: { c: Case; markers: EvidenceMarker[]; figures: Figure[] }) {
  const { selectedId: picked, hoveredId, hover } = useScene();
  const select = inspect;
  const selectedId = sceneIdOf(picked);
  const { width: w, depth: d } = c.roomMm;
  const pad = 200;
  return (
    <svg
      className="scene-plan"
      viewBox={`${-pad} ${-pad} ${w + 2 * pad} ${d + 2 * pad}`}
      role="img"
      aria-label={`План: ${c.title}`}
    >
      {c.floorMm ? (
        <polygon points={floorPolygon(c).map((p) => p.join(",")).join(" ")} fill={C.floor} stroke={C.edge} strokeWidth={20} />
      ) : (
        <rect x={0} y={0} width={w} height={d} fill={C.floor} stroke={C.edge} strokeWidth={20} />
      )}
      {c.places
        .filter(
          (p) =>
            p.rectMm &&
            (p.rectMm[2] - p.rectMm[0]) * (p.rectMm[3] - p.rectMm[1]) <
              0.9 * w * d,
        )
        .map((p) => {
          const [x0, z0, x1, z1] = p.rectMm as number[];
          const on = p.id === selectedId || p.id === hoveredId;
          return (
            <g
              key={p.id}
              onClick={() => select(p.id)}
              onMouseEnter={() => hover(p.id)}
              onMouseLeave={() => hover(null)}
            >
              <rect
                x={x0}
                y={z0}
                width={x1 - x0}
                height={z1 - z0}
                fill={C.zone}
                fillOpacity={on ? 0.3 : 0.1}
                stroke={C.zone}
                strokeWidth={12}
              />
              <text x={x0 + 60} y={z0 + 160} fontSize={120} fill={C.muted}>
                {p.label}
              </text>
            </g>
          );
        })}
      {c.furniture.map((f) => (
        <rect
          key={f.id}
          x={f.minMm[0]}
          y={f.minMm[2]}
          width={f.maxMm[0] - f.minMm[0]}
          height={f.maxMm[2] - f.minMm[2]}
          transform={svgTurn(f)}
          fill={f.color ?? C.furniture}
          stroke={C.furnitureEdge}
          strokeWidth={10}
        />
      ))}
      {figures.map((f) => {
        const color = f.kind === "stated" ? C.stated : personColor(c, f.objectId);
        const [x, , z] = f.positionMm;
        const hx = x + Math.sin(f.heading) * 220;
        const hz = z + Math.cos(f.heading) * 220;
        return (
          <g key={f.key} data-figure={f.key} onClick={() => f.objectId && select(f.objectId)} style={{ cursor: "pointer" }}>
            {f.route && f.walking && (
              <polyline points={f.route.map((p) => `${p[0]},${p[2]}`).join(" ")} fill="none" stroke={color} strokeWidth={18} strokeDasharray="90 60" opacity={0.7} />
            )}
            <circle cx={x} cy={z} r={150} fill={f.kind === "observed" ? color : "none"} fillOpacity={0.35} stroke={color} strokeWidth={30} strokeDasharray={f.kind === "observed" ? undefined : "60 40"} />
            {/* направление взгляда (у лежащего — где голова) */}
            <line x1={x} y1={z} x2={hx} y2={hz} stroke={color} strokeWidth={26} />
            <text x={x + 190} y={z} fontSize={130} fill={color}>
              {f.name}
              {f.pose === "lying" ? ", лежит" : f.pose === "sitting" ? ", сидит" : ""}
              {KIND[f.kind]}
            </text>
          </g>
        );
      })}
      {markers.map((m, i) => {
        // метки в одной точке (кружка и смыв с неё) раздвигаем по горизонтали, как в 3D — по вертикали
        const twins = markers
          .slice(0, i)
          .filter(
            (o) =>
              Math.hypot(
                o.positionMm[0] - m.positionMm[0],
                o.positionMm[2] - m.positionMm[2],
              ) < 200,
          ).length;
        const x = m.positionMm[0] + twins * 260;
        return (
          <g
            key={m.id}
            data-marker={m.id}
            role="button"
            tabIndex={0}
            aria-label={`${m.number}. ${m.label}`}
            onClick={() => select(m.id)}
            onKeyDown={(e) =>
              (e.key === "Enter" || e.key === " ") && select(m.id)
            }
            style={{ cursor: "pointer" }}
          >
            <rect
              x={x - 110}
              y={m.positionMm[2] - 110}
              width={220}
              height={220}
              rx={16}
              fill={m.id === selectedId ? C.text : C.marker}
            />
            <text
              x={x}
              y={m.positionMm[2] + 45}
              fontSize={130}
              textAnchor="middle"
              fill={C.bg}
            >
              {m.number}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
