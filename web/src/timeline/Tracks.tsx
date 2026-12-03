// Шкала времени: треки людей и предметов. Точка — наблюдение с иконкой материала, серое — пропуск без данных,
// полупрозрачная полоса «Версия» — только у выбранной версии. Клик по дорожке ставит момент, по точке — открывает материал.
import { useMemo, useRef } from "react";
import { useScene } from "../state/scene";
import type { Case, Hypothesis } from "../types/generated";
import { clockAt } from "../scene/units.ts";
import { nameOf, SOURCE_TYPE } from "../ui/labels";
import { useSheet } from "../ui/sheet";
import { caseEnd, segments, type Certainty, CERTAINTY_LABEL } from "./certainty.ts";
import { tracks } from "./tracks.ts";
import "./timeline.css";

const pct = (t: number, end: number) => `${(100 * t) / end}%`;

const ICON: Record<string, string> = {
  log: "M3 4h10M3 8h10M3 12h6",
  photo: "M2 5h3l1-2h4l1 2h3v8H2zM8 11a2 2 0 1 0 0-4 2 2 0 0 0 0 4z",
  video: "M2 4h9v8H2zM11 7l3-2v6l-3-2",
  document: "M4 2h6l3 3v9H4zM6 8h5M6 11h5",
  statement: "M2 3h12v8H7l-3 3v-3H2z",
  lab: "M6 2v4L2.5 13h11L10 6V2M5 2h6",
  measurement: "M2 10l8-8 4 4-8 8zM5 7l1 1M7 5l1 1",
  reference: "M3 2h9v12H3zM6 5h4",
  scan: "M2 5V2h3M11 2h3v3M14 11v3h-3M5 14H2v-3",
  other: "M8 3v10M3 8h10",
};

export function Tracks({ c, hypotheses }: { c: Case; hypotheses: Hypothesis[] }) {
  const t = useScene((s) => s.t);
  const setT = useScene((s) => s.setT);
  const select = useScene((s) => s.select);
  const selectedId = useScene((s) => s.selectedId);
  const hid = useScene((s) => s.selectedHypothesisId);
  const openSheet = useSheet((s) => s.open);
  const h = hypotheses.find((x) => x.id === hid) ?? null;
  const end = caseEnd(c);
  const list = useMemo(() => tracks(c, h), [c, h]);
  const segs = useMemo(() => segments(c), [c]);
  const lanesRef = useRef<HTMLDivElement>(null);

  const hours: number[] = [];
  for (let x = 0; x <= end; x += 3600) hours.push(x);

  function seek(e: React.MouseEvent) {
    const box = lanesRef.current?.getBoundingClientRect();
    if (!box) return;
    const raw = ((e.clientX - box.left) / box.width) * end;
    setT(Math.max(0, Math.min(end, Math.round(raw / 30) * 30)));
  }

  return (
    <div className="tracks" data-testid="tracks">
      <div className="tracks-legend" aria-label="Обозначения">
        <span><i className="tracks-key tracks-key--point" aria-hidden="true" /> наблюдение (клик — материал)</span>
        <span><i className="tracks-key tracks-key--gap" aria-hidden="true" /> пропуск: данных нет (в сцене — только предположение)</span>
        <span><i className="tracks-key tracks-key--version" aria-hidden="true" /> {h ? `версия ${h.id}: предположение` : "версия: выберите под сценой"}</span>
      </div>
      <div className="tracks-grid">
        <div className="tracks-names">
          <span className="tracks-name tracks-name--sum">Весь вечер</span>
          {list.map((tr) => (
            <button
              key={tr.objectId}
              type="button"
              className="tracks-name"
              aria-pressed={selectedId === tr.objectId}
              onClick={() => select(tr.objectId)}
              title={tr.label}
            >
              {tr.label}
              {tr.kind === "item" && <span className="muted"> · предмет</span>}
            </button>
          ))}
          <span className="tracks-name tracks-name--axis" aria-hidden="true" />
        </div>
        <div className="tracks-lanes" ref={lanesRef}>
          <div className="tracks-lane tracks-lane--sum" onClick={seek} aria-hidden="true">
            {segs.map((s) => (
              <i key={s.from} className={`tl-seg tl-seg--${s.status}`} style={{ left: pct(s.from, end), width: pct(s.to - s.from, end) }} title={label(s.status)} />
            ))}
          </div>
          {list.map((tr) => (
            <div key={tr.objectId} className="tracks-lane" data-track={tr.objectId} onClick={seek}>
              {tr.gaps.map((g) => (
                <i
                  key={g.from}
                  className="tracks-gap"
                  style={{ left: pct(g.from, end), width: pct(g.to - g.from, end) }}
                  title={`${tr.label}: нет данных ${clockAt(c.startClock, g.from)}–${clockAt(c.startClock, g.to)}`}
                />
              ))}
              {tr.version.map((v) => (
                <span
                  key={v.predictionId}
                  className="tracks-version"
                  data-how={v.how}
                  style={{ left: pct(v.from, end), width: v.to > v.from ? pct(v.to - v.from, end) : undefined }}
                  title={`Версия ${h?.id}: ${nameOf(c, v.placeId)}, ${clockAt(c.startClock, v.from)}–${clockAt(c.startClock, v.to)} (предположение, не наблюдение)`}
                  data-testid="version-band"
                >
                  Версия {h?.id}: {nameOf(c, v.placeId)}
                </span>
              ))}
              {tr.points.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className="tracks-point"
                  data-reviewed={p.reviewed}
                  style={{ left: pct(p.t, end) }}
                  onClick={(e) => {
                    e.stopPropagation();
                    setT(p.t);
                    select(tr.objectId);
                    openSheet(p.sourceId);
                  }}
                  title={`${clockAt(c.startClock, p.t)} — ${tr.label}: ${nameOf(c, p.placeId)}${p.direction === "in" ? " (вход)" : p.direction === "out" ? " (выход)" : ""}. ${SOURCE_TYPE[p.sourceType] ?? "материал"}: ${nameOf(c, p.sourceId)}`}
                  aria-label={`${clockAt(c.startClock, p.t)}, ${tr.label}, ${nameOf(c, p.placeId)}: открыть материал`}
                  data-point={p.id}
                >
                  <svg viewBox="0 0 16 16" aria-hidden="true">
                    <path d={ICON[p.sourceType] ?? ICON.other} />
                  </svg>
                </button>
              ))}
            </div>
          ))}
          <div className="tracks-axis" aria-hidden="true">
            {hours.map((x) => (
              <span key={x} style={{ left: pct(x, end) }}>
                {clockAt(c.startClock, x)}
              </span>
            ))}
          </div>
          {t !== null && (
            <b className="tracks-cursor" style={{ left: pct(t, end) }} aria-hidden="true">
              <span>{clockAt(c.startClock, t)}</span>
            </b>
          )}
        </div>
      </div>
    </div>
  );
}

const label = (s: Certainty) => CERTAINTY_LABEL[s];
