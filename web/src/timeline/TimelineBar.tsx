// Плеер момента под сценой: пуск и пауза, шаг к соседнему наблюдению, скорость, дорожка с тем,
// насколько восстановлен каждый отрезок вечера (установлено / неопределённо / неизвестно).
// Статус виден не только цветом: сплошная заливка, штриховка, пустая дорожка и строка с текстом.
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useScene } from "../state/scene";
import { useSim } from "../state/sim";
import { simSpans, simWindow } from "../scene/simPose.ts";
import type { Case } from "../types/generated";
import { clockAt } from "../scene/units.ts";
import { CERTAINTY_LABEL, anchors, caseEnd, segments, shares, statusAt, stepAnchor, type Certainty } from "./certainty.ts";
import "./timeline.css";

/** Сколько секунд дела проходит за секунду просмотра. */
const SPEEDS = [
  { rate: 60, label: "1 мин/с" },
  { rate: 300, label: "5 мин/с" },
  { rate: 900, label: "15 мин/с" },
];

const pct = (t: number, end: number) => `${(100 * t) / end}%`;
const percent = (share: number) => `${Math.round(share * 100)} %`;

export function TimelineBar({ c, children }: { c: Case; children?: ReactNode }) {
  const t = useScene((s) => s.t);
  const setT = useScene((s) => s.setT);
  const select = useScene((s) => s.select);
  const end = caseEnd(c);
  const list = useMemo(() => anchors(c), [c]);
  const segs = useMemo(() => segments(c), [c]);
  const share = useMemo(() => shares(segs), [segs]);
  const playing = useScene((s) => s.playing);
  const setPlaying = useScene((s) => s.setPlaying);
  const [rate, setRate] = useState(300);
  const ev = useScene((s) => s.versionEvent);
  // сценарий событий с предметами этого дела: окно на шкале, шаги — в реальном времени
  const sim = useSim((s) => (s.caseId === c.id ? s.result : null));
  const simWin = useMemo(() => simWindow(sim), [sim]);

  // Воспроизведение: время дела идёт от кадра к кадру; в конце — пауза.
  // Там, где кто-то идёт, падает или его тащат, — реальное время: иначе движение проскакивает за кадр.
  const tRef = useRef(t);
  tRef.current = t;
  useEffect(() => {
    if (!playing) return;
    let last = performance.now();
    let raf = requestAnimationFrame(function tick(now) {
      const cur = tRef.current ?? 0;
      const res = useSim.getState().result;
      const spans = [...useScene.getState().slowSpans, ...(useSim.getState().caseId === c.id ? simSpans(res) : [])];
      const slow = spans.some(([a, b]) => cur >= a && cur < b);
      let next = Math.min(end, cur + (Math.min(100, now - last) / 1000) * (slow ? 1 : rate));
      // не перескакиваем начало движения
      const entering = spans.find(([a]) => cur < a && next >= a);
      if (entering) next = entering[0];
      // «Показать сценарий»: пауза в его конце
      const stopAt = useSim.getState().stopAt;
      const stop = stopAt !== null && cur < stopAt && next >= stopAt;
      if (stop) {
        next = stopAt;
        useSim.getState().setStopAt(null);
      }
      last = now;
      setT(next);
      if (next >= end || stop) setPlaying(false);
      else raf = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(raf);
  }, [playing, rate, end, setT, c.id]);

  // Другое дело — остановиться.
  useEffect(() => setPlaying(false), [c.id, setPlaying]);

  function toggle() {
    if (!playing && (t === null || t >= end)) setT(0);
    setPlaying(!playing);
  }

  function step(dir: 1 | -1) {
    const a = stepAnchor(list, t ?? (dir > 0 ? -1 : end + 1), dir);
    if (!a) return;
    setPlaying(false);
    setT(a.t);
  }

  const now = t === null ? null : statusAt(segs, t);
  const hours: number[] = [];
  for (let h = 0; h <= end; h += 3600) hours.push(h);

  return (
    <div className="tl" data-testid="timeline">
      <div className="tl-row">
        <div className="tl-controls" role="group" aria-label="Воспроизведение">
          <button type="button" className="tl-btn" onClick={() => step(-1)} aria-label="Предыдущее наблюдение" title="Предыдущее наблюдение" data-testid="tl-prev">
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 2v12M13 2 5 8l8 6z" /></svg>
          </button>
          <button
            type="button"
            className="tl-btn tl-btn--play"
            onClick={toggle}
            aria-label={playing ? "Пауза" : "Воспроизвести"}
            aria-pressed={playing}
            title={playing ? "Пауза" : "Воспроизвести"}
            data-testid="tl-play"
          >
            {playing ? (
              <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 2h3v12H4zM9 2h3v12H9z" /></svg>
            ) : (
              <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 2l10 6-10 6z" /></svg>
            )}
          </button>
          <button type="button" className="tl-btn" onClick={() => step(1)} aria-label="Следующее наблюдение" title="Следующее наблюдение" data-testid="tl-next">
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M13 2v12M3 2l8 6-8 6z" /></svg>
          </button>
          <select className="tl-speed" value={rate} onChange={(e) => setRate(Number(e.target.value))} aria-label="Скорость" data-testid="tl-speed">
            {SPEEDS.map((s) => (
              <option key={s.rate} value={s.rate}>
                {s.label}
              </option>
            ))}
          </select>
        </div>
        <strong className="scene-clock num" aria-live="off">
          {t === null ? "--:--" : clockAt(c.startClock, t)}
        </strong>
        {children}
      </div>

      <div className="tl-track">
        <div className="tl-anchors">
          {list.map((a) => (
            <button
              key={a.id}
              type="button"
              className="tl-anchor"
              data-reliable={a.reliable}
              style={{ left: pct(a.t, end) }}
              onClick={() => {
                setPlaying(false);
                setT(a.t);
                select(a.objectId);
              }}
              title={`${clockAt(c.startClock, a.t)} — ${a.label}`}
              aria-label={`${clockAt(c.startClock, a.t)}, ${a.label}`}
            />
          ))}
        </div>
        <div className="tl-band" aria-hidden="true">
          {segs.map((s) => (
            <i key={s.from} className={`tl-seg tl-seg--${s.status}`} style={{ left: pct(s.from, end), width: pct(s.to - s.from, end) }} />
          ))}
        </div>
        {ev && (
          <i
            className="tl-event"
            style={{ left: pct(ev.from, end), width: `max(4px, ${pct(ev.to - ev.from, end)})` }}
            title={`Событие версии ${ev.hypothesisId}: ${clockAt(c.startClock, ev.from)}`}
            aria-hidden="true"
          />
        )}
        {simWin && (
          <i
            className="tl-event tl-event--sim"
            style={{ left: pct(simWin[0], end), width: `max(4px, ${pct(simWin[1] - simWin[0], end)})` }}
            title={`Сценарий с предметами: ${clockAt(c.startClock, simWin[0])}`}
            aria-hidden="true"
            data-testid="tl-sim"
          />
        )}
        {t !== null && <b className="tl-cursor" style={{ left: pct(t, end) }} aria-hidden="true" />}
        <input
          className="tl-range"
          type="range"
          min={0}
          max={end}
          step={30}
          value={t ?? 0}
          onChange={(e) => {
            setPlaying(false);
            setT(Number(e.target.value));
          }}
          aria-label="Момент времени"
          aria-valuetext={t === null ? "не выбран" : `${clockAt(c.startClock, t)}, ${now ? CERTAINTY_LABEL[now.status] : ""}`}
          data-testid="tl-range"
        />
        <div className="tl-hours" aria-hidden="true">
          {hours.map((h) => (
            <span key={h} style={{ left: pct(h, end) }}>
              {clockAt(c.startClock, h)}
            </span>
          ))}
        </div>
      </div>

      {ev && <EventLoupe ev={ev} t={t} onT={(v) => { setPlaying(false); setT(v); }} />}

      <div className="tl-row tl-row--status">
        <p className="tl-status" aria-live="polite" data-testid="tl-status" data-status={now?.status ?? "none"}>
          {now ? (
            <>
              <Swatch status={now.status} />
              <b>{CERTAINTY_LABEL[now.status]}</b>
              <span>{now.why}</span>
            </>
          ) : (
            <span>Момент не выбран: нажмите ▶ или передвиньте ползунок</span>
          )}
        </p>
        <ul className="tl-legend" aria-label="Доля вечера">
          {(["known", "partial", "unknown"] as Certainty[]).map((s) => (
            <li key={s}>
              <Swatch status={s} />
              {CERTAINTY_LABEL[s]} <span className="num">{percent(share[s])}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function Swatch({ status }: { status: Certainty }) {
  return <i className={`tl-swatch tl-seg--${status}`} aria-hidden="true" />;
}

/** Секунды до и после удара: «−1,24 с», «удар», «+0,40 с». */
export function fromImpact(t: number, impactT: number): string {
  const d = Math.round((t - impactT) * 100) / 100;
  if (Math.abs(d) < 0.005) return "удар";
  return `${d < 0 ? "−" : "+"}${Math.abs(d).toFixed(2).replace(".", ",")} с`;
}

/**
 * Лупа события версии: на общей дорожке вечер идёт часами, и несколько секунд падения или удара — это доля пикселя.
 * Здесь те же секунды растянуты на всю ширину с шагом 0,02 с: ползунок можно крутить и смотреть позу в каждый момент.
 */
function EventLoupe({ ev, t, onT }: { ev: { hypothesisId: string; from: number; to: number; impactT: number }; t: number | null; onT: (t: number) => void }) {
  const span = ev.to - ev.from;
  const inside = t !== null && t >= ev.from && t <= ev.to;
  const at = (x: number) => `${(100 * (x - ev.from)) / span}%`;
  return (
    <div className="tl-loupe" data-testid="tl-loupe">
      <span className="tl-loupe-label">
        Лупа · {ev.hypothesisId}
      </span>
      <div className="tl-loupe-track">
        <i className="tl-loupe-impact" style={{ left: at(ev.impactT) }} aria-hidden="true" />
        {inside && <b className="tl-cursor tl-loupe-cursor" style={{ left: at(t as number) }} aria-hidden="true" />}
        <input
          className="tl-range"
          type="range"
          min={ev.from}
          max={ev.to}
          step={0.02}
          value={inside ? (t as number) : ev.from}
          onChange={(e) => onT(Number(e.target.value))}
          aria-label="Момент события версии, шаг 0,02 с"
          aria-valuetext={inside ? fromImpact(t as number, ev.impactT) : "вне события"}
          data-testid="tl-loupe-range"
        />
      </div>
      <strong className="num tl-loupe-clock" data-inside={inside}>
        {inside ? fromImpact(t as number, ev.impactT) : "вне события"}
      </strong>
    </div>
  );
}
