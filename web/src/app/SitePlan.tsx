// Схема места происшествия — чертёж по данным дела, как его чертят на миллиметровке при осмотре:
// стены и проёмы, обстановка, следы крови, жёлтые метки улик с теми же номерами, что в сцене и на схеме связей,
// размеры помещения и масштабная линейка. Ничего не нарисовано «для красоты»: всё — из case.json.
// Один чертёж в трёх местах: реестр (выбор дела), раздел «Место происшествия» (с людьми в момент t)
// и фрагмент в контекстной панели (crop — только окрестность выбранного, с той же линейкой).
// Метки — кнопки HTML поверх чертежа: их видно с клавиатуры, а выбранная метка переезжает между планом
// реестра, планом дела и 3D (view-transition-name «nit-picked»).
import { type CSSProperties, Fragment, useLayoutEffect, useRef, useState } from "react";
import { placeRect, evidenceMarkers } from "../scene/caseGeometry.ts";
import { markerPlace, markerShape } from "../scene/evidenceSupport.ts";
import { planPath, poseAt, stepsOf } from "../scene/simPose.ts";
import { floorPolygon, svgTurn } from "../scene/footprint.ts";
import { type Figure, personColor } from "../scene/people.ts";
import type { Case, SimStep } from "../types/generated";
import { usePrefs } from "../state/prefs.ts";
import { type Box, FIGURE_KIND, labelSpot, planCaption, textWidth } from "./planPeople.ts";
import { formatLength, REGION_INFO, scaleStepLabel, scaleStepMm } from "./regions.ts";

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

export interface SitePlanProps {
  c: Case;
  selectedId?: string | null;
  /** Клик по метке; без него метки — просто таблички. */
  onPick?: (id: string) => void;
  /** Люди в момент t (раздел «Место происшествия»): по материалам и участники события версии. */
  figures?: Figure[];
  /** Версия, событие которой сейчас показано: подпись участников «версия H2». */
  versionId?: string | null;
  /** Что подсветить: объекты и зоны (основание, фрагмент плана). */
  focus?: { ids: string[]; zones: string[] } | null;
  /** Показать только окрестность focus. */
  crop?: boolean;
  /** Выбранная метка переезжает при переходе экрана (только у видимого плана). */
  travel?: boolean;
  /** Прорисовка стен при появлении (реестр). */
  draw?: boolean;
  label?: string;
  /** Метка, которую только что показали на плане: коротко пульсирует (n — чтобы повтор тоже пульсировал). */
  ping?: { id: string; n: number } | null;
  /** Действие у выбранной метки («Показать в 3D»). */
  action?: { label: string; run: (id: string) => void; testid: string };
  /** Постановка метки (своё дело): щелчок по чертежу отдаёт точку в мм; draft — черновая метка. */
  place?: { onPoint: (x: number, z: number) => void; draft?: [number, number] | null } | null;
  /** Мебель: щелчок выбирает; выбранную в своём деле можно перетащить (onDrop — новая точка центра, мм; отказ сервера — откат). */
  furniture?: { selectedId: string | null; onPick: (id: string) => void; onDrop?: (id: string, at: [number, number]) => Promise<unknown> } | null;
  /** Сценарий событий с предметами: траектории сервера и момент плеера. */
  sim?: { steps: SimStep[]; t: number | null } | null;
}

const FIXED_MODELS = new Set(["door", "window"]);

/** След от предмета на плане: при наклоне ящик «ложится» — проекция длиннее по оси наклона. */
function footprint(size: [number, number, number], pitchDeg: number, rollDeg: number): [number, number] {
  const p = (Math.abs(pitchDeg) * Math.PI) / 180;
  const r = (Math.abs(rollDeg) * Math.PI) / 180;
  const [w, h, d] = size;
  return [w * Math.cos(r) + h * Math.sin(r), d * Math.cos(p) + h * Math.sin(p)];
}

export function SitePlan({ c, selectedId = null, onPick, figures = [], versionId = null, focus = null, crop = false, travel = false, draw = false, label, ping = null, action, place = null, furniture: pick = null, sim = null }: SitePlanProps) {
  const { width: w, depth: d } = c.roomMm;
  const markers = evidenceMarkers(c);
  // единицы и вид табличек — по стандарту региона из шапки
  const region = usePrefs((s) => s.region);
  const len = (mm: number) => formatLength(mm, region);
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
  // масштабная линейка: 1 м на большом листе, 0,5 м на фрагменте, деления по 10 см;
  // в США — 3 фута или 1 фут, деления по 6 дюймов
  const step = scaleStepMm(region);
  const imperial = REGION_INFO[region].imperial;
  const bar = unit > 3000 ? step : imperial ? step / 3 : step / 2;
  const cell = imperial ? 152.4 : 100;
  const barLabel = unit > 3000 ? scaleStepLabel(region) : imperial ? "1 фут" : "0,5 м";
  const barX = vb.x + unit * 0.04;
  const barY = vb.y + unit * 0.035;
  const at = (x: number, z: number): CSSProperties => ({ left: `${(100 * (x - vb.x)) / vb.w}%`, top: `${(100 * (z - vb.y)) / vb.h}%` });
  // подписи людей — в пикселях экрана, а не в долях помещения: на узкой лестнице и в широкой лаборатории один кегль
  const boxRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [boxW, setBoxW] = useState(0);
  const hasPeople = figures.length > 0;
  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!el || !hasPeople || typeof ResizeObserver === "undefined") return;
    setBoxW(el.getBoundingClientRect().width);
    const ro = new ResizeObserver(([e]) => setBoxW(e.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, [hasPeople]);
  const people = planPeople(c, figures, markers, vb, boxW > 0 ? vb.w / boxW : unit / 900, versionId);

  // перетаскивание выбранной мебели: смещение в мм до ответа сервера; при отказе предмет возвращается
  const [drag, setDrag] = useState<{ id: string; from: [number, number]; dx: number; dz: number; pending: boolean } | null>(null);
  const dragged = useRef(false);
  const toMm = (e: { clientX: number; clientY: number }): [number, number] | null => {
    const m = svgRef.current?.getScreenCTM();
    if (!m) return null;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    return [p.x, p.y];
  };
  const simIds = sim ? [...new Set(sim.steps.filter((x) => x.track.length).map((x) => x.objectId))] : [];
  const simFurniture = new Set(simIds.filter((id) => c.furniture.some((f) => f.id === id)));

  return (
    <div className="plan" data-crop={crop || undefined} data-placing={place ? true : undefined}>
      <div
        className="plan-box"
        ref={boxRef}
        style={{ "--ar": vb.w / vb.h } as CSSProperties}
        onClick={
          place
            ? (e) => {
                // экран → миллиметры чертежа: обратная матрица SVG учитывает поля и вписывание viewBox
                const svg = svgRef.current;
                const m = svg?.getScreenCTM();
                if (!svg || !m) return;
                const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
                place.onPoint(Math.round(p.x), Math.round(p.y));
              }
            : undefined
        }
        data-testid={place ? "plan-placing" : undefined}
      >
        <svg
          ref={svgRef}
          key={c.id}
          className="siteplan"
          data-draw={draw || undefined}
          viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`}
          role="img"
          aria-label={label ?? `Схема места происшествия: ${c.title}, помещение ${len(w)} на ${len(d)}, меток улик: ${markers.length}`}
        >
          {/* обстановка — под стенами */}
          <g className="siteplan-furniture" data-pick={(pick && !place) || undefined}>
            {c.furniture.map((f) => {
              const on = pick?.selectedId === f.id;
              const d = drag?.id === f.id ? drag : null;
              const canDrag = on && !!pick?.onDrop && !place && !FIXED_MODELS.has(f.model ?? "");
              const live = pick && !place;
              return (
                <g key={f.id} transform={d ? `translate(${d.dx} ${d.dz})` : undefined}>
                  <rect
                    x={Math.min(f.minMm[0], f.maxMm[0])}
                    y={Math.min(f.minMm[2], f.maxMm[2])}
                    width={Math.abs(f.maxMm[0] - f.minMm[0])}
                    height={Math.abs(f.maxMm[2] - f.minMm[2])}
                    transform={svgTurn(f)}
                    vectorEffect="non-scaling-stroke"
                    data-furniture={f.id}
                    data-on={on || undefined}
                    data-drag={canDrag || undefined}
                    data-ghost={simFurniture.has(f.id) || undefined}
                    data-pending={d?.pending || undefined}
                    role={live ? "button" : undefined}
                    tabIndex={live ? 0 : undefined}
                    aria-label={live ? `${f.label}: выбрать${canDrag ? ", перетащить" : ""}` : undefined}
                    aria-pressed={live ? on : undefined}
                    onKeyDown={live ? (e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), pick.onPick(f.id)) : undefined}
                    onClick={
                      live
                        ? (e) => {
                            e.stopPropagation();
                            if (dragged.current) return void (dragged.current = false);
                            pick.onPick(f.id);
                          }
                        : undefined
                    }
                    onPointerDown={
                      canDrag
                        ? (e) => {
                            const at = toMm(e);
                            if (!at || drag?.pending) return;
                            e.currentTarget.setPointerCapture(e.pointerId);
                            setDrag({ id: f.id, from: at, dx: 0, dz: 0, pending: false });
                          }
                        : undefined
                    }
                    onPointerMove={
                      canDrag
                        ? (e) => {
                            if (!d || d.pending) return;
                            const at = toMm(e);
                            if (at) setDrag({ ...d, dx: Math.round(at[0] - d.from[0]), dz: Math.round(at[1] - d.from[1]) });
                          }
                        : undefined
                    }
                    onPointerUp={
                      canDrag
                        ? () => {
                            if (!d || d.pending) return;
                            // меньше 2 % листа — это щелчок, а не перенос
                            if (Math.hypot(d.dx, d.dz) < unit * 0.02) return setDrag(null);
                            dragged.current = true;
                            setDrag({ ...d, pending: true });
                            const [cx, cz] = [(f.minMm[0] + f.maxMm[0]) / 2, (f.minMm[2] + f.maxMm[2]) / 2];
                            void pick.onDrop!(f.id, [Math.round(cx + d.dx), Math.round(cz + d.dz)]).finally(() => setDrag(null));
                          }
                        : undefined
                    }
                  >
                    <title>{f.label}</title>
                  </rect>
                </g>
              );
            })}
          </g>
          {c.floorMm ? (
            // комната из скана может быть не прямоугольной: стены по контуру пола
            <polygon className="siteplan-walls" points={floorPolygon(c).map((p) => p.join(",")).join(" ")} pathLength={1} vectorEffect="non-scaling-stroke" />
          ) : (
            <rect className="siteplan-walls" x={0} y={0} width={w} height={d} pathLength={1} vectorEffect="non-scaling-stroke" />
          )}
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
          {/* сценарий с предметами: пунктир пути и предмет в момент плеера; где он стоял — бледным контуром */}
          {sim && simIds.length > 0 && (
            <g className="siteplan-sim" data-testid="plan-sim">
              {simIds.map((id) => {
                const first = stepsOf(sim.steps, id)[0];
                const p = poseAt(sim.steps, id, sim.t);
                if (!p) return null;
                const path = planPath(sim.steps, id);
                const [cx, , cz] = p.centerMm;
                const furn = first.objectKind === "furniture";
                const [fw, fd] = footprint(first.sizeMm, p.pitchDeg, p.rollDeg);
                return (
                  <g key={id} data-sim={id} data-verdict={first.verdict}>
                    {path.length > 1 && <polyline className="siteplan-sim-path" points={path.map((q) => q.join(",")).join(" ")} vectorEffect="non-scaling-stroke" />}
                    {furn ? (
                      <rect
                        className="siteplan-sim-thing"
                        x={cx - fw / 2}
                        y={cz - fd / 2}
                        width={fw}
                        height={fd}
                        transform={p.yawDeg ? `rotate(${-p.yawDeg} ${cx} ${cz})` : undefined}
                        vectorEffect="non-scaling-stroke"
                      >
                        <title>{first.objectLabel}</title>
                      </rect>
                    ) : (
                      <circle className="siteplan-sim-item" cx={cx} cy={cz} r={Math.max(60, first.sizeMm[0] / 2)} vectorEffect="non-scaling-stroke">
                        <title>{first.objectLabel}</title>
                      </circle>
                    )}
                  </g>
                );
              })}
            </g>
          )}
          {/* люди в момент t: сплошной контур — по материалам, пунктир — предположение или со слов, красный пунктир — версия.
              Зона — когда место известно только до зоны. Подпись обходит номера улик. */}
          <g className="siteplan-people">
            {people.map(({ f, r, color, zone, caption, spot, lineH }) => (
              <g
                key={f.key}
                className={`siteplan-person siteplan-person--${f.kind}`}
                style={{ "--person": color } as CSSProperties}
                data-figure={f.objectId ?? f.key}
                data-kind={f.kind}
                data-doing={f.doing}
              >
                {zone && <rect className="siteplan-person-zone" x={zone[0]} y={zone[1]} width={zone[2] - zone[0]} height={zone[3] - zone[1]} vectorEffect="non-scaling-stroke" />}
                {f.route && f.route.length > 1 && (f.walking || f.action?.kind === "dragged" || f.action?.kind === "drag" || !f.action) && (
                  <polyline points={f.route.map((p) => `${p[0]},${p[2]}`).join(" ")} vectorEffect="non-scaling-stroke" className="siteplan-route" />
                )}
                <circle cx={f.positionMm[0]} cy={f.positionMm[2]} r={r} vectorEffect="non-scaling-stroke">
                  <title>{`${f.name}: ${FIGURE_KIND[f.kind]}. ${f.note}`}</title>
                </circle>
                {/* куда обращён (у лежащего — где голова) */}
                <line
                  className="siteplan-heading"
                  x1={f.positionMm[0] + Math.sin(f.heading) * r * 0.55}
                  y1={f.positionMm[2] + Math.cos(f.heading) * r * 0.55}
                  x2={f.positionMm[0] + Math.sin(f.heading) * r * 1.45}
                  y2={f.positionMm[2] + Math.cos(f.heading) * r * 1.45}
                  vectorEffect="non-scaling-stroke"
                />
                <text x={spot.x} y={spot.y} textAnchor={spot.anchor} fontSize={lineH * 0.93}>
                  <tspan className="siteplan-person-name">{f.name.split(" ")[0]}</tspan>
                  {caption && (
                    <tspan className="siteplan-person-doing" x={spot.x} dy={lineH} fontSize={lineH * 0.8}>
                      {caption}
                    </tspan>
                  )}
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
                {len(w)}
              </text>
              <line x1={dimX} y1={0} x2={dimX} y2={d} vectorEffect="non-scaling-stroke" />
              <line x1={dimX - tick} y1={tick} x2={dimX + tick} y2={-tick} vectorEffect="non-scaling-stroke" />
              <line x1={dimX - tick} y1={d + tick} x2={dimX + tick} y2={d - tick} vectorEffect="non-scaling-stroke" />
              <text x={dimX - text * 0.45} y={d / 2} textAnchor="middle" transform={`rotate(-90 ${dimX - text * 0.45} ${d / 2})`}>
                {len(d)}
              </text>
            </g>
          )}
          <g className="siteplan-scale" fontSize={text * 0.85}>
            {Array.from({ length: Math.round(bar / cell) }, (_, i) => (
              <rect key={i} x={barX + i * cell} y={barY} width={cell} height={text * 0.45} className={i % 2 ? "odd" : "even"} />
            ))}
            <rect className="frame" x={barX} y={barY} width={Math.round(bar / cell) * cell} height={text * 0.45} vectorEffect="non-scaling-stroke" />
            <text x={barX + bar + text * 0.4} y={barY + text * 0.45}>
              {barLabel}
            </text>
          </g>
        </svg>
        {/* метки улик: жёлтые таблички с номером, те же, что в 3D и на схеме связей. На полу и на опоре — треугольник,
            на стене и на боку мебели — квадратная наклейка с чертой стены (в РФ — со стрелкой к следу) */}
        <div className="plan-tags" data-style={REGION_INFO[region].style}>
          {markers.map((m, i) => {
            const on = selectedId === m.id;
            const hit = focusIds.has(m.id);
            // метки в одной точке (предмет и проба с него) встают рядом, как в 3D: номера не закрывают друг друга
            const twins = markers.slice(0, i).filter((o) => Math.hypot(o.positionMm[0] - m.positionMm[0], o.positionMm[2] - m.positionMm[2]) < 60).length;
            const spot = markerPlace(c, m.positionMm);
            const shape = markerShape(spot.support);
            const wallDeg = spot.normal ? Math.round((Math.atan2(spot.normal[1], spot.normal[0]) * 180) / Math.PI) : 0;
            const pos = { ...at(m.positionMm[0], m.positionMm[2]), "--i": i, "--twin": twins } as CSSProperties;
            const look = { ...pos, "--wall-deg": `${wallDeg}deg` } as CSSProperties;
            const style: CSSProperties = travel && on ? { ...look, viewTransitionName: "nit-picked" } : look;
            const props = {
              className: "plan-tag",
              style,
              "data-marker": m.id,
              "data-shape": shape,
              "data-support": spot.support,
              "data-label": m.label,
              "data-on": on || undefined,
              "data-focus": hit || undefined,
            };
            return onPick ? (
              <Fragment key={m.id}>
                <button
                  key={on && ping?.id === m.id ? `ping-${ping.n}` : "tag"}
                  type="button"
                  {...props}
                  data-ping={(on && ping?.id === m.id) || undefined}
                  aria-pressed={on}
                  aria-label={`${m.number}. ${m.label}`}
                  onClick={() => onPick(m.id)}
                >
                  {m.number}
                </button>
                {on && action && (
                  <button type="button" className="plan-tag-act" style={pos} onClick={() => action.run(m.id)} data-testid={action.testid}>
                    {action.label}
                  </button>
                )}
              </Fragment>
            ) : (
              <span key={m.id} {...props} title={`${m.number}. ${m.label}`}>
                {m.number}
              </span>
            );
          })}
          {place?.draft && (
            <span className="plan-tag plan-tag--draft" style={at(place.draft[0], place.draft[1])} aria-hidden="true" data-testid="plan-draft">
              +
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

interface PlacedPerson {
  f: Figure;
  r: number;
  color: string;
  zone: number[] | null;
  caption: string;
  lineH: number;
  spot: ReturnType<typeof labelSpot>;
}

/**
 * Люди на плане: метка, зона (если место известно только до зоны), подпись «имя / что делает».
 * Подпись ставится туда, где она не закрывает таблички с номерами улик, других людей и уже поставленные подписи.
 */
function planPeople(
  c: Case,
  figures: Figure[],
  markers: ReturnType<typeof evidenceMarkers>,
  vb: { x: number; y: number; w: number; h: number },
  mmPerPx: number,
  versionId: string | null,
): PlacedPerson[] {
  // метка человека — не меньше 8 px и не меньше плеч (около 300 мм в ширину)
  const r = Math.max(150, 8 * mmPerPx);
  const lineH = 14 * mmPerPx;
  // табличка номера — 24 × 22 px с запасом; двойники сдвинуты на 28 px (как в CSS .plan-tag)
  const tagW = 15 * mmPerPx;
  const tagH = 13 * mmPerPx;
  const avoid: Box[] = markers.map((m, i) => {
    const twins = markers.slice(0, i).filter((o) => Math.hypot(o.positionMm[0] - m.positionMm[0], o.positionMm[2] - m.positionMm[2]) < 60).length;
    const x = m.positionMm[0] + twins * 28 * mmPerPx;
    return { x0: x - tagW, y0: m.positionMm[2] - tagH, x1: x + tagW, y1: m.positionMm[2] + tagH };
  });
  for (const f of figures) avoid.push({ x0: f.positionMm[0] - r, y0: f.positionMm[2] - r, x1: f.positionMm[0] + r, y1: f.positionMm[2] + r });
  const bounds: Box = { x0: vb.x, y0: vb.y, x1: vb.x + vb.w, y1: vb.y + vb.h };
  const room = c.roomMm.width * c.roomMm.depth;
  return figures.map((f) => {
    const caption = planCaption(f, versionId);
    const name = f.name.split(" ")[0];
    const w = Math.max(textWidth(name, lineH * 0.93), textWidth(caption, lineH * 0.8));
    const spot = labelSpot(f.positionMm[0], f.positionMm[2], r, { w, lineH, lines: caption ? 2 : 1 }, avoid, bounds);
    avoid.push(spot.box);
    // зона во всё помещение («был в комнате») ничего не уточняет — не рисуем
    const z = f.zone ? placeRect(c, f.zone) : null;
    const zone = z && !z.coarse && (z.rect[2] - z.rect[0]) * (z.rect[3] - z.rect[1]) < 0.6 * room ? z.rect : null;
    return { f, r, color: f.objectId ? personColor(c, f.objectId) : "#d4c6b0", zone, caption, lineH, spot };
  });
}

/** Легенда плана: что значат знаки. Только знаки, которые есть на этом чертеже. */
export function PlanLegend({ people = false, version = false, zones = false }: { people?: boolean; version?: boolean; zones?: boolean }) {
  const info = REGION_INFO[usePrefs((s) => s.region)];
  return (
    <ul className="plan-legend" aria-label="Обозначения плана" data-testid="plan-legend">
      <li>
        <i className="plan-key plan-key--tent" aria-hidden="true">1</i>улика на полу или на опоре: {info.tent}
      </li>
      <li>
        <i className="plan-key plan-key--tag" aria-hidden="true">2</i>на стене или на боку мебели: {info.sticker}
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
      {version && (
        <li>
          <i className="plan-key plan-key--version" aria-hidden="true" />по версии, не наблюдение
        </li>
      )}
    </ul>
  );
}
