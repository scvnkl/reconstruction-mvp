// Схема места происшествия — чертёж по данным дела, как его чертят на миллиметровке при осмотре:
// стены и проёмы, обстановка, следы крови, жёлтые метки улик с теми же номерами, что в сцене и на схеме связей,
// размеры помещения и масштабная линейка. Ничего не нарисовано «для красоты»: всё — из case.json.
// При смене дела чертёж прорисовывается один раз (стены → обстановка → метки); при «меньше движения» — сразу.
import type { Case } from "../types/generated";
import { evidenceMarkers } from "../scene/caseGeometry.ts";

const metres = (mm: number) => `${(mm / 1000).toFixed(2).replace(".", ",")} м`;

/** Проём (дверь, окно) на ближайшей стене: отрезок вдоль стены. */
function openingSegment(w: number, d: number, at: [number, number, number], width: number): [number, number, number, number] {
  const [x, , z] = at;
  const walls = [
    { dist: Math.abs(z), seg: [x - width / 2, 0, x + width / 2, 0] },
    { dist: Math.abs(d - z), seg: [x - width / 2, d, x + width / 2, d] },
    { dist: Math.abs(x), seg: [0, z - width / 2, 0, z + width / 2] },
    { dist: Math.abs(w - x), seg: [w, z - width / 2, w, z + width / 2] },
  ];
  walls.sort((a, b) => a.dist - b.dist);
  return walls[0].seg as [number, number, number, number];
}

export function SitePlan({ c }: { c: Case }) {
  const { width: w, depth: d } = c.roomMm;
  const unit = Math.max(w, d);
  const pad = unit * 0.12;
  const text = unit * 0.034;
  const markers = evidenceMarkers(c);
  const tag = text * 1.5;
  const tick = unit * 0.012;
  const dimY = d + pad * 0.45;
  const dimX = -pad * 0.45;
  // масштабная линейка: 1 м, если помещение больше 3 м, иначе 0,5 м; деления по 10 см
  const bar = unit > 3000 ? 1000 : 500;
  const barX = 0;
  const barY = -pad * 0.55;
  return (
    <svg
      key={c.id}
      className="siteplan"
      viewBox={`${-pad} ${-pad} ${w + 2 * pad} ${d + 2 * pad}`}
      role="img"
      aria-label={`Схема места происшествия: ${c.title}, помещение ${metres(w)} на ${metres(d)}, меток улик: ${markers.length}`}
    >
      {/* обстановка — под стенами */}
      <g className="siteplan-furniture">
        {c.furniture.map((f) => (
          <rect
            key={f.id}
            x={Math.min(f.minMm[0], f.maxMm[0])}
            y={Math.min(f.minMm[2], f.maxMm[2])}
            width={Math.abs(f.maxMm[0] - f.minMm[0])}
            height={Math.abs(f.maxMm[2] - f.minMm[2])}
            vectorEffect="non-scaling-stroke"
          >
            <title>{f.label}</title>
          </rect>
        ))}
      </g>
      <rect className="siteplan-walls" x={0} y={0} width={w} height={d} pathLength={1} vectorEffect="non-scaling-stroke" />
      <g className="siteplan-openings">
        {c.openings
          .filter((o) => o.anchorMm && o.widthMm)
          .map((o) => {
            const [x1, y1, x2, y2] = openingSegment(w, d, o.anchorMm!, o.widthMm!);
            return (
              <line key={o.id} x1={x1} y1={y1} x2={x2} y2={y2} vectorEffect="non-scaling-stroke">
                <title>{o.label}</title>
              </line>
            );
          })}
      </g>
      <g className="siteplan-stains">
        {c.stains.map((s) => (
          <circle key={s.id} cx={s.positionMm[0]} cy={s.positionMm[2]} r={Math.max(40, Math.max(s.widthMm, s.lengthMm) / 2)} />
        ))}
      </g>
      {/* размеры помещения: выносные линии с засечками */}
      <g className="siteplan-dims" fontSize={text}>
        <line x1={0} y1={dimY} x2={w} y2={dimY} vectorEffect="non-scaling-stroke" />
        <line x1={-tick} y1={dimY + tick} x2={tick} y2={dimY - tick} vectorEffect="non-scaling-stroke" />
        <line x1={w - tick} y1={dimY + tick} x2={w + tick} y2={dimY - tick} vectorEffect="non-scaling-stroke" />
        <text x={w / 2} y={dimY - text * 0.45} textAnchor="middle">
          {metres(w)}
        </text>
        <line x1={dimX} y1={0} x2={dimX} y2={d} vectorEffect="non-scaling-stroke" />
        <line x1={dimX - tick} y1={tick} x2={dimX + tick} y2={-tick} vectorEffect="non-scaling-stroke" />
        <line x1={dimX - tick} y1={d + tick} x2={dimX + tick} y2={d - tick} vectorEffect="non-scaling-stroke" />
        <text x={dimX - text * 0.45} y={d / 2} textAnchor="middle" transform={`rotate(-90 ${dimX - text * 0.45} ${d / 2})`}>
          {metres(d)}
        </text>
      </g>
      {/* масштабная линейка: чёрно-белые деления по 10 см */}
      <g className="siteplan-scale" fontSize={text * 0.85}>
        {Array.from({ length: bar / 100 }, (_, i) => (
          <rect key={i} x={barX + i * 100} y={barY} width={100} height={text * 0.45} className={i % 2 ? "odd" : "even"} />
        ))}
        <text x={barX + bar + text * 0.4} y={barY + text * 0.45}>
          {bar === 1000 ? "1 м" : "0,5 м"}
        </text>
      </g>
      {/* метки улик: жёлтые таблички с номером */}
      <g className="siteplan-markers" fontSize={tag * 0.62}>
        {markers.map((m, i) => (
          <g key={m.id} className="siteplan-marker" style={{ "--i": i } as React.CSSProperties} transform={`translate(${m.positionMm[0]} ${m.positionMm[2]})`}>
            <title>{`${m.number}. ${m.label}`}</title>
            <rect x={-tag / 2} y={-tag / 2} width={tag} height={tag} rx={tag * 0.08} />
            <text y={tag * 0.22} textAnchor="middle">
              {m.number}
            </text>
          </g>
        ))}
      </g>
    </svg>
  );
}
