// Запасной режим без WebGL: план комнаты сверху (SVG). Клики и источники работают так же, как в 3D.
import { sceneIdOf, useScene } from "../state/scene";
import type { Case } from "../types/generated";
import type { EvidenceMarker } from "./caseGeometry.ts";
import { observationsNear } from "./caseGeometry.ts";
import { C } from "./palette";

export function Plan2D({ c, markers }: { c: Case; markers: EvidenceMarker[] }) {
  const { selectedId: picked, hoveredId, t, select, hover } = useScene();
  const selectedId = sceneIdOf(picked);
  const { width: w, depth: d } = c.roomMm;
  const pad = 200;
  const people = observationsNear(c, t).filter((o) => o.positionMm);
  return (
    <svg
      className="scene-plan"
      viewBox={`${-pad} ${-pad} ${w + 2 * pad} ${d + 2 * pad}`}
      role="img"
      aria-label={`План: ${c.title}`}
    >
      <rect
        x={0}
        y={0}
        width={w}
        height={d}
        fill={C.floor}
        stroke={C.edge}
        strokeWidth={20}
      />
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
          fill={C.furniture}
          stroke={C.furnitureEdge}
          strokeWidth={10}
        />
      ))}
      {people.map(({ obs, label, positionMm }) => (
        <g key={obs.id}>
          <circle
            cx={positionMm![0]}
            cy={positionMm![2]}
            r={130}
            fill="none"
            stroke={C.person}
            strokeWidth={30}
          />
          <text
            x={positionMm![0] + 170}
            y={positionMm![2]}
            fontSize={130}
            fill={C.person}
          >
            {label.split(",")[0]}
          </text>
        </g>
      ))}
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
            <circle
              cx={x}
              cy={m.positionMm[2]}
              r={110}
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
