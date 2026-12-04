// Схема места происшествия — чертёж по данным дела, как его чертят на миллиметровке при осмотре:
// стены и проёмы, обстановка, следы крови, жёлтые метки улик с теми же номерами, что в сцене и на схеме связей,
// размеры помещения и масштабная линейка. Ничего не нарисовано «для красоты»: всё — из case.json.
// Один чертёж в трёх местах: реестр (выбор дела), раздел «Место происшествия» (с людьми в момент t)
// и фрагмент в контекстной панели (crop — только окрестность выбранного, с той же линейкой).
// Метки — кнопки HTML поверх чертежа: их видно с клавиатуры, а выбранная метка переезжает между планом
// реестра, планом дела и 3D (view-transition-name «nit-picked»).
import type { CSSProperties } from "react";
import { placeRect, evidenceMarkers } from "../scene/caseGeometry.ts";
import type { Figure } from "../scene/people.ts";
import type { Case } from "../types/generated";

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

const FIGURE_KIND: Record<Figure["kind"], string> = { observed: "по материалам", assumed: "предположение", stated: "со слов", version: "версия" };

export interface SitePlanProps {
  c: Case;
  selectedId?: string | null;
  /** Клик по метке; без него метки — просто таблички. */
  onPick?: (id: string) => void;
  /** Люди в момент t (раздел «Место происшествия»). */
  figures?: Figure[];
  /** Что подсветить: объекты и зоны (основание, фрагмент плана). */
  focus?: { ids: string[]; zones: string[] } | null;
  /** Показать только окрестность focus. */
  crop?: boolean;
  /** Выбранная метка переезжает при переходе экрана (только у видимого плана). */
  travel?: boolean;
  /** Прорисовка стен при появлении (реестр). */
  draw?: boolean;
  label?: string;
}

export function SitePlan({ c, selectedId = null, onPick, figures = [], focus = null, crop = false, travel = false, draw = false, label }: SitePlanProps) {
  const { width: w, depth: d } = c.roomMm;
  const markers = evidenceMarkers(c);
  const focusIds = new Set(focus?.ids ?? []);
  const zones = (focus?.zones ?? []).map((id) => ({ id, label: c.places.find((p) => p.id === id)?.label ?? id, r: placeRect(c, id)?.rect })).filter((z) => z.r);

  // окно чертежа: всё помещение с полями или окрестность выделенного
  let vb = (() => {
    const unit = Math.max(w, d);
    const pad = unit * 0.12;
    return { x: -pad, y: -pad, w: w + 2 * pad, h: d + 2 * pad };
  })();
  if (crop && focus) {
    const pts: [number, number][] = [];
    for (const m of markers) if (focusIds.has(m.id)) pts.push([m.positionMm[0], m.positionMm[2]]);
    for (const z of zones) {
      const [x0, z0, x1, z1] = z.r as number[];
      pts.push([x0, z0], [x1, z1]);
    }
    for (const id of focusIds) {
      const op = c.openings.find((o) => o.id === id);
      if (op?.anchorMm) pts.push([op.anchorMm[0], op.anchorMm[2]]);
    }
    if (pts.length) {
      const xs = pts.map((p) => p[0]);
      const zs = pts.map((p) => p[1]);
      const margin = 700;
      let x0 = Math.min(...xs) - margin;
      let x1 = Math.max(...xs) + margin;
      let z0 = Math.min(...zs) - margin;
      let z1 = Math.max(...zs) + margin;
      // не уже 2,4 × 1,6 м: вокруг выбранного видна обстановка
      if (x1 - x0 < 2400) [x0, x1] = [(x0 + x1) / 2 - 1200, (x0 + x1) / 2 + 1200];
      if (z1 - z0 < 1600) [z0, z1] = [(z0 + z1) / 2 - 800, (z0 + z1) / 2 + 800];
      vb = { x: x0, y: z0, w: x1 - x0, h: z1 - z0 };
    }
  }
  const unit = Math.max(vb.w, vb.h);
  const text = unit * 0.026;
  const tick = unit * 0.01;
  const full = !crop;
  const dimY = d + (vb.y + vb.h - d) * 0.45;
  const dimX = vb.x * 0.45;
  // масштабная линейка: 1 м на большом листе, 0,5 м на фрагменте; деления по 10 см
  const bar = unit > 3000 ? 1000 : 500;
  const barX = vb.x + unit * 0.04;
  const barY = vb.y + unit * 0.035;
  const at = (x: number, z: number): CSSProperties => ({ left: `${(100 * (x - vb.x)) / vb.w}%`, top: `${(100 * (z - vb.y)) / vb.h}%` });
  const people = figures.filter((f) => f.objectId);

  return (
    <div className="plan" data-crop={crop || undefined}>
      <div className="plan-box" style={{ "--ar": vb.w / vb.h } as CSSProperties}>
        <svg
          key={c.id}
          className="siteplan"
          data-draw={draw || undefined}
          viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`}
          role="img"
          aria-label={label ?? `Схема места происшествия: ${c.title}, помещение ${metres(w)} на ${metres(d)}, меток улик: ${markers.length}`}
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
                  <line key={o.id} x1={x1} y1={y1} x2={x2} y2={y2} vectorEffect="non-scaling-stroke" data-on={focusIds.has(o.id) || undefined}>
                    <title>{o.label}</title>
                  </line>
                );
              })}
          </g>
          {/* зоны основания: положение известно до зоны, а не до точки — пунктир */}
          <g className="siteplan-zones">
            {zones.map((z) => {
              const [x0, z0, x1, z1] = z.r as number[];
              return (
                <g key={z.id}>
                  <rect x={x0} y={z0} width={x1 - x0} height={z1 - z0} vectorEffect="non-scaling-stroke" />
                  <text x={x0 + text * 0.4} y={z0 + text * 1.1} fontSize={text * 0.9}>
                    {z.label.split(",")[0]}
                  </text>
                </g>
              );
            })}
          </g>
          <g className="siteplan-stains">
            {c.stains.map((s) => (
              <circle key={s.id} cx={s.positionMm[0]} cy={s.positionMm[2]} r={Math.max(40, Math.max(s.widthMm, s.lengthMm) / 2)} />
            ))}
          </g>
          {/* люди в момент t: сплошной контур — по материалам, пунктир — предположение или со слов */}
          <g className="siteplan-people">
            {people.map((f) => (
              <g key={f.key} className={`siteplan-person siteplan-person--${f.kind}`} data-figure={f.objectId ?? undefined}>
                {f.route && f.route.length > 1 && (
                  <polyline points={f.route.map((p) => `${p[0]},${p[2]}`).join(" ")} vectorEffect="non-scaling-stroke" className="siteplan-route" />
                )}
                <circle cx={f.positionMm[0]} cy={f.positionMm[2]} r={Math.max(160, unit * 0.022)} vectorEffect="non-scaling-stroke">
                  <title>{`${f.name}: ${FIGURE_KIND[f.kind]}. ${f.note}`}</title>
                </circle>
                <text x={f.positionMm[0]} y={f.positionMm[2] - Math.max(160, unit * 0.022) - text * 0.4} fontSize={text * 0.95} textAnchor="middle">
                  {f.name.split(" ")[0]}
                  {f.kind !== "observed" ? ` · ${FIGURE_KIND[f.kind]}` : ""}
                </text>
              </g>
            ))}
          </g>
          {/* размеры помещения: выносные линии с засечками (на фрагменте — только линейка) */}
          {full && (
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
          )}
          <g className="siteplan-scale" fontSize={text * 0.85}>
            {Array.from({ length: bar / 100 }, (_, i) => (
              <rect key={i} x={barX + i * 100} y={barY} width={100} height={text * 0.45} className={i % 2 ? "odd" : "even"} />
            ))}
            <text x={barX + bar + text * 0.4} y={barY + text * 0.45}>
              {bar === 1000 ? "1 м" : "0,5 м"}
            </text>
          </g>
        </svg>
        {/* метки улик: жёлтые таблички с номером, те же, что в 3D и на схеме связей */}
        <div className="plan-tags">
          {markers.map((m, i) => {
            const on = selectedId === m.id;
            const hit = focusIds.has(m.id);
            // метки в одной точке (предмет и проба с него) встают рядом, как в 3D: номера не закрывают друг друга
            const twins = markers.slice(0, i).filter((o) => Math.hypot(o.positionMm[0] - m.positionMm[0], o.positionMm[2] - m.positionMm[2]) < 60).length;
            const style: CSSProperties = { ...at(m.positionMm[0], m.positionMm[2]), "--i": i, "--twin": twins } as CSSProperties;
            if (travel && on) style.viewTransitionName = "nit-picked";
            const props = {
              className: "plan-tag",
              style,
              "data-marker": m.id,
              "data-label": m.label,
              "data-on": on || undefined,
              "data-focus": hit || undefined,
            };
            return onPick ? (
              <button key={m.id} type="button" {...props} aria-pressed={on} aria-label={`${m.number}. ${m.label}`} onClick={() => onPick(m.id)}>
                {m.number}
              </button>
            ) : (
              <span key={m.id} {...props} title={`${m.number}. ${m.label}`}>
                {m.number}
              </span>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/** Легенда плана: что значат знаки. Только знаки, которые есть на этом чертеже. */
export function PlanLegend({ people = false, zones = false }: { people?: boolean; zones?: boolean }) {
  return (
    <ul className="plan-legend" aria-label="Обозначения плана">
      <li>
        <i className="plan-key plan-key--tag" aria-hidden="true">1</i>метка улики
      </li>
      <li>
        <i className="plan-key plan-key--blood" aria-hidden="true" />след крови
      </li>
      {zones && (
        <li>
          <i className="plan-key plan-key--zone" aria-hidden="true" />зона: место известно приблизительно
        </li>
      )}
      {people && (
        <>
          <li>
            <i className="plan-key plan-key--observed" aria-hidden="true" />человек по материалам
          </li>
          <li>
            <i className="plan-key plan-key--assumed" aria-hidden="true" />предположение или со слов
          </li>
        </>
      )}
    </ul>
  );
}
