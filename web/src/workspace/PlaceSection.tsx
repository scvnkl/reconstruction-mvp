// Раздел «Место происшествия»: большой план или 3D в одном поле («План / 3D»), плеер момента и шкала времени.
// План и сцена берут одни и те же данные и числа (useReconstruction): те же номера меток, те же люди в момент t,
// тот же выбор. Переход в 3D начинается с кадра сверху, совпадающего с планом (workspace/placeSwitch.ts).
import { type CSSProperties, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api/client";
import { inspect } from "../app/navigate";
import { floorPolygon } from "../scene/footprint.ts";
import { useCaseEdit, usePlacing } from "../state/edit";
import { insideFloor } from "../ui/materials";
import { startNewMark } from "./marking";
import { moveFurniture, useFurnitureEdit } from "./furniture";
import { useSim } from "../state/sim";
import { PlanLegend, SitePlan } from "../app/SitePlan";
import { labelOf } from "../scene/caseGeometry.ts";
import { MODE_LABEL, hasWebGL } from "../scene/modes";
import { SceneView } from "../scene/SceneView";
import { clockAt } from "../scene/units.ts";
import { useReconstruction, type Reconstruction } from "../scene/useReconstruction";
import { useInspector } from "../state/inspector";
import { sceneIdOf, useScene } from "../state/scene";
import type { PlaceView } from "../state/route.ts";
import { useWorkspace } from "../state/workspace";
import { CERTAINTY_LABEL, anchors, segments, statusAt } from "../timeline/certainty.ts";
import { TimelineBar } from "../timeline/TimelineBar";
import { Tracks } from "../timeline/Tracks";
import type { BpaResult, Case, CaseView, DripResult, Hypothesis } from "../types/generated";
import { ErrorBoundary } from "../ui/ErrorBoundary";
import { sortVersions } from "../ui/order.ts";
import { Segmented } from "./CaseWorkspace";
import { BLEND_MS, cancelSwitch, showIn3d, switchPlaceView, useStage } from "./placeSwitch";

export function PlaceTools({ c }: { c: Case }) {
  const v = useWorkspace((s) => s.placeView);
  const target = useStage((s) => s.target);
  return (
    <>
      <Segmented<PlaceView>
        label="Вид места происшествия"
        value={target ?? v}
        options={[
          ["plan", "План"],
          ["3d", "3D"],
        ]}
        onChange={(next) => void switchPlaceView(next)}
        testid="view"
      />
      <Layers c={c} />
      <ScenarioTool />
      <MarkTool />
    </>
  );
}

/** «Сценарий»: что сделали с предметами — подвинули, бросили, опрокинули; расчёт сервера, показ на плане и в 3D. */
function ScenarioTool() {
  const on = useInspector((s) => s.item?.kind === "scenario");
  return (
    <button
      type="button"
      className="ws-tool"
      aria-pressed={on}
      onClick={() => (on ? useInspector.getState().close() : useInspector.getState().open({ kind: "scenario" }))}
      data-testid="tool-scenario"
    >
      Сценарий
    </button>
  );
}

/** «Поставить метку» — только в своём деле: показательные не меняются. */
function MarkTool() {
  const { own } = useCaseEdit();
  const placing = usePlacing((s) => s.placing);
  if (!own) return null;
  const on = placing?.mode === "new";
  return (
    <button
      type="button"
      className="ws-tool"
      aria-pressed={on}
      onClick={() => {
        if (!on) return startNewMark();
        usePlacing.getState().stop();
        const ins = useInspector.getState();
        if (ins.item?.kind === "mark") ins.close();
      }}
      data-testid="tool-mark"
    >
      Поставить метку
    </button>
  );
}

/** Полоса над планом в режиме щелчка: что делать, ошибка точки, отмена (и Esc). */
function PlacingBar() {
  const placing = usePlacing((s) => s.placing);
  const error = usePlacing((s) => s.error);
  useEffect(() => {
    if (!placing) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && usePlacing.getState().stop();
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [placing]);
  if (!placing) return null;
  return (
    <div className="placing" role="status" data-testid="placing-bar">
      <p>
        {placing.mode === "new"
          ? "Щёлкните по плану, где лежит улика"
          : placing.mode === "target"
            ? `Щёлкните по плану: ${placing.label}`
            : placing.mode === "furniture"
              ? `Щёлкните, куда поставить центр «${placing.label}»`
              : `Щёлкните новое место для «${placing.label}»`}
        {error && (
          <span className="placing-error" role="alert" data-testid="placing-error">
            {error}
          </span>
        )}
      </p>
      <button
        type="button"
        className="btn btn--quiet"
        onClick={() => {
          usePlacing.getState().stop();
          const ins = useInspector.getState();
          if (placing.mode === "new" && ins.item?.kind === "mark") ins.close();
        }}
        data-testid="placing-cancel"
      >
        Отмена (Esc)
      </button>
    </div>
  );
}

export function PlaceSection({ view, active }: { view: CaseView; active: boolean }) {
  const c = view.case;
  const rec = useReconstruction(view);
  const placeView = useWorkspace((s) => s.placeView);
  const timelineOpen = useWorkspace((s) => s.timelineOpen);
  const selected = useScene((s) => sceneIdOf(s.selectedId));
  const people = useScene((s) => s.layers.people);
  const { mounted, warm, blend, ping } = useStage();
  const webgl = useMemo(hasWebGL, []);
  // объёмная сцена есть: WebGL работает и сцена не ушла в план из-за сбоя
  const sceneMode = useScene((s) => s.activeMode);
  const three = webgl && sceneMode !== "plan";

  // другое дело — сцена монтируется заново
  useEffect(() => () => cancelSwitch(), [c.id]);
  // 3D открыт по адресу или ссылкой «Открыть в сцене» — монтируем сразу
  useEffect(() => {
    if (placeView === "3d" && !mounted) useStage.setState({ mounted: true });
  }, [placeView, mounted]);
  // пока человек смотрит план, сцена тихо загружается: первое переключение на 3D — без ожидания
  useEffect(() => {
    if (!active || mounted || !webgl) return;
    const id = setTimeout(() => useStage.setState({ mounted: true }), 1200);
    return () => clearTimeout(id);
  }, [active, mounted, webgl]);

  const on3d = placeView === "3d";
  // постановка метки (своё дело): только на плане и только пока раздел открыт
  const { reload } = useCaseEdit();
  const placing = usePlacing((s) => s.placing);
  const draft = usePlacing((s) => s.point);
  useEffect(() => {
    if (!active || on3d) usePlacing.getState().stop();
  }, [active, on3d]);
  const onPoint = async (x: number, z: number) => {
    const st = usePlacing.getState();
    if (!st.placing) return;
    if (!insideFloor(floorPolygon(c), x, z)) return st.setError("Точка вне комнаты: щёлкните внутри контура пола.");
    if (st.placing.mode === "new") return st.setPoint([x, z]);
    if (st.placing.mode === "target") {
      useSim.getState().patchStep(st.placing.stepId, { toMm: [x, z], toId: null });
      return st.stop();
    }
    if (st.placing.mode === "furniture") {
      const fid = st.placing.id;
      if (await moveFurniture(c, fid, { centerMm: [x, z] }, reload)) st.stop();
      else st.setError(useFurnitureEdit.getState().error);
      return;
    }
    const { id } = st.placing;
    const y = c.objects.find((o) => o.id === id)?.pointMm?.[1] ?? 0;
    try {
      await api.patchMark(c.id, id, { pointMm: [x, y, z] });
      await reload();
      usePlacing.getState().stop();
      inspect(id);
    } catch (e) {
      usePlacing.getState().setError(e instanceof Error ? e.message : String(e));
    }
  };
  // план показывает тех же людей, что и 3D: по материалам и участников события версии в момент t
  const figures = useMemo(() => (people ? [...rec.figures, ...rec.actors, ...(rec.ghost ? [rec.ghost] : [])] : []), [people, rec.figures, rec.actors, rec.ghost]);
  const hid = useScene((s) => s.selectedHypothesisId);
  // мебель на плане выбирается щелчком; в своём деле выбранную можно перетащить — проверку делает сервер
  const { own } = useCaseEdit();
  const furniture = useMemo(
    () => ({
      selectedId: selected,
      onPick: (id: string) => inspect(id),
      onDrop: own ? (id: string, at: [number, number]) => moveFurniture(c, id, { centerMm: at }, reload) : undefined,
    }),
    [selected, own, c, reload],
  );
  // сценарий с предметами этого дела: где предмет в момент плеера
  const simResult = useSim((s) => (s.caseId === c.id ? s.result : null));
  const t = useScene((s) => s.t);
  return (
    <div className="place" data-view={placeView}>
      <div className="place-stage" data-testid="place-stage" data-blend={blend ?? undefined} style={{ "--blend-ms": `${BLEND_MS}ms` } as CSSProperties}>
        <div className="place-plan" hidden={on3d && blend !== "toPlan" && blend !== "prePlan"} data-testid="place-plan">
          <SitePlan
            c={c}
            selectedId={selected}
            onPick={(id) => inspect(id)}
            figures={figures}
            versionId={hid}
            travel={active && !on3d}
            ping={ping}
            action={three && !placing ? { label: "Показать в 3D", run: showIn3d, testid: "tag-show-3d" } : undefined}
            place={placing ? { onPoint: (x, z) => void onPoint(x, z), draft: placing.mode === "new" ? draft : null } : null}
            furniture={furniture}
            sim={simResult ? { steps: simResult.steps, t } : null}
            label={`План места происшествия: ${c.title}. Метки улик — кнопки; выбранная — ${selected ? labelOf(c, selected) : "нет"}`}
          />
          <PlacingBar />
          <PlanLegend
            people={figures.some((f) => f.kind !== "version")}
            version={figures.some((f) => f.kind === "version")}
            zones={figures.some((f) => f.zone)}
          />
        </div>
        {mounted && (
          <div className="place-3d" data-shown={on3d || blend !== null || undefined} aria-hidden={!on3d || undefined}>
            <ErrorBoundary where="scene">
              <SceneView view={view} rec={rec} active={active && on3d} live={active && (on3d || warm)} />
            </ErrorBoundary>
          </div>
        )}
      </div>
      <NowReadout c={c} rec={rec} hypotheses={view.state.hypotheses} />
      <Player c={c} rec={rec} hypotheses={view.state.hypotheses} />
      {timelineOpen && (
        <div className="place-tracks" data-testid="tracks-panel">
          <Tracks c={c} hypotheses={view.state.hypotheses} />
        </div>
      )}
    </div>
  );
}

/** Плеер: момент, шаг по наблюдениям, версия и её событие, раскрытие подробной шкалы. */
function Player({ c, rec, hypotheses }: { c: Case; rec: Reconstruction; hypotheses: Hypothesis[] }) {
  const hid = useScene((s) => s.selectedHypothesisId);
  const open = useWorkspace((s) => s.timelineOpen);
  return (
    <div className="place-player">
      <TimelineBar c={c}>
        <label className="player-version">
          <span>Версия</span>
          <select value={hid ?? ""} onChange={(e) => useScene.getState().selectHypothesis(e.target.value || null)} data-testid="version-select">
            <option value="">только наблюдения</option>
            {sortVersions(hypotheses).map((h) => (
              <option key={h.id} value={h.id}>
                {h.id}: {h.title}
              </option>
            ))}
          </select>
        </label>
        {rec.reen && (
          <button type="button" className="btn btn--line" onClick={rec.playEvent} title={rec.reen.summary} data-testid="play-event">
            ▶ Событие версии
          </button>
        )}
        <button
          type="button"
          className="btn btn--line player-tracks"
          aria-expanded={open}
          aria-controls="place-tracks"
          onClick={() => useWorkspace.getState().setTimelineOpen(!open)}
          data-testid="timeline-toggle"
        >
          {open ? "Свернуть шкалу" : "Шкала времени"}
        </button>
      </TimelineBar>
    </div>
  );
}

/**
 * Что на экране в этот момент — полоса над плеером, читается с одного взгляда: чьё это — наблюдение из материала
 * или событие версии (реконструкция), и кто сейчас вне помещения. Где наблюдений нет — так и сказано, с причиной.
 */
function NowReadout({ c, rec, hypotheses }: { c: Case; rec: Reconstruction; hypotheses: Hypothesis[] }) {
  const t = useScene((s) => s.t);
  const ev = useScene((s) => s.versionEvent);
  const list = useMemo(() => anchors(c), [c]);
  const segs = useMemo(() => segments(c), [c]);
  if (t === null)
    return (
      <div className="now" data-testid="now" data-kind="none">
        <p className="now-line muted">Момент не выбран: нажмите ▶ или передвиньте ползунок — план и сцена покажут, кто где был.</p>
      </div>
    );
  const inEvent = ev && t >= ev.from && t <= ev.to;
  const near = list.filter((a) => Math.abs(a.t - t) <= 60).sort((a, b) => Math.abs(a.t - t) - Math.abs(b.t - t))[0];
  const st = statusAt(segs, t);
  const hyp = inEvent ? hypotheses.find((h) => h.id === ev.hypothesisId) : null;
  const src = near ? c.sources.find((s) => s.id === near.sourceId) : null;
  return (
    <div className="now" data-testid="now" data-kind={inEvent ? "version" : near ? "observation" : st?.status} aria-live="off">
      <span className="visually-hidden">{clockAt(c.startClock, t)}</span>
      {inEvent ? (
        <p className="now-line">
          <span className="now-badge now-badge--version">Событие версии {ev.hypothesisId}</span>
          <span>реконструкция по версии{hyp ? `: ${hyp.title}` : ""}, а не наблюдение</span>
        </p>
      ) : near ? (
        <p className="now-line">
          <span className={`now-badge now-badge--observed${near.reliable ? "" : " now-badge--weak"}`}>{near.reliable ? "Наблюдение" : "Со слов"}</span>
          <span>
            {near.label}
            {src ? ` — ${src.label}` : ""}
            {Math.abs(near.t - t) > 1 ? ` (в ${clockAt(c.startClock, near.t)})` : ""}
          </span>
        </p>
      ) : (
        st && (
          <p className="now-line">
            <span className={`now-badge now-badge--${st.status}`}>{CERTAINTY_LABEL[st.status]}</span>
            <span>{st.why}</span>
          </p>
        )
      )}
      {rec.offscene.length > 0 && (
        <p className="now-off" data-testid="offscene">
          Вне помещения:{" "}
          {rec.offscene.map((o, i) => (
            <span key={o.obs.id}>
              {i > 0 && "; "}
              {o.label.split(",")[0]} — {o.placeLabel}, {clockAt(c.startClock, o.obs.t as number)}
            </span>
          ))}
        </p>
      )}
    </div>
  );
}

/** «Слои»: что показать поверх плана и сцены, и режим сцены с причиной — справка, а не главный экран. */
function Layers({ c }: { c: Case }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const layers = useScene((s) => s.layers);
  const hasBpa = useScene((s) => Object.keys(s.bpa).length + Object.keys(s.drips).length > 0);
  const board = useScene((s) => s.showBoardThreads);
  const mode = useScene((s) => s.activeMode);
  const reason = useScene((s) => s.modeReason);
  const fps = useScene((s) => s.fps);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    addEventListener("pointerdown", away);
    return () => removeEventListener("pointerdown", away);
  }, [open]);

  async function toggleBpa() {
    const s = useScene.getState();
    if (s.layers.bpa && hasBpa) return s.setLayer("bpa", false);
    s.setLayer("bpa", true);
    if (hasBpa) return;
    setBusy(true);
    setError(null);
    try {
      for (const p of c.patterns) {
        const r = await api.runBpa(c.id, { patternId: p.id });
        if (p.kind === "impact") s.setBpa(r.computed as unknown as BpaResult);
        else s.setDrip(r.computed as unknown as DripResult);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="layers"
      ref={ref}
      onKeyDown={(e) => {
        if (e.key === "Escape" && open) {
          e.preventDefault();
          setOpen(false);
          ref.current?.querySelector<HTMLElement>(".layers-btn")?.focus();
        }
      }}
    >
      <button type="button" className="ws-tool layers-btn" aria-expanded={open} aria-controls="layers-panel" onClick={() => setOpen(!open)} data-testid="layers">
        Слои
      </button>
      <div className="layers-panel" id="layers-panel" hidden={!open} role="group" aria-label="Слои сцены">
        {c.patterns.length > 0 && (
          <label className="layers-row">
            <input type="checkbox" checked={layers.bpa && hasBpa} onChange={toggleBpa} disabled={busy} data-testid="load-bpa" />
            <span>
              Нити брызг и капли
              <small>{busy ? "считаю…" : hasBpa ? "расчёт эксперта по брызгам, только в 3D" : "посчитать по узорам дела, только в 3D"}</small>
            </span>
          </label>
        )}
        <label className="layers-row">
          <input type="checkbox" checked={board} onChange={() => useScene.getState().toggleBoardThreads()} data-testid="layer-board" />
          <span>
            Связи со схемы связей
            <small>подтверждённые, только в 3D</small>
          </span>
        </label>
        <label className="layers-row">
          <input type="checkbox" checked={layers.people} onChange={(e) => useScene.getState().setLayer("people", e.target.checked)} data-testid="layer-people" />
          <span>
            Люди в выбранный момент
            <small>сплошной контур — по материалам, пунктир — со слов или предположение</small>
          </span>
        </label>
        {error && (
          <p className="panel-error" role="alert">
            Эксперт не ответил: {error}
          </p>
        )}
        <dl className="layers-mode">
          <dt>Режим сцены</dt>
          <dd data-testid="layers-mode">
            {mode ? MODE_LABEL[mode] : "сцена ещё не открыта"}
            {fps !== null && mode !== "plan" && <span className="num">, {fps} кадров/с</span>}
          </dd>
          {reason && (
            <>
              <dt>Почему</dt>
              <dd>{reason}</dd>
            </>
          )}
        </dl>
      </div>
    </div>
  );
}
