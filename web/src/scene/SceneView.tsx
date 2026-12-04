// 3D-сцена дела: режимы с автоматическим переходом при сбоях, метки улик, нити брызг, перемотка и призраки.
// Панели и источники доступны в любом режиме, включая план без WebGL.
import { Canvas } from "@react-three/fiber";
import {
  Component,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { api, mediaUrl } from "../api/client";
import { sceneIdOf, useScene } from "../state/scene";
import type { BpaResult, CaseView, DripResult, PhysicsReport } from "../types/generated";
import { evidenceMarkers, labelOf, observationsNear } from "./caseGeometry.ts";
import { CameraRig } from "./CameraRig";
import { BoardThreads3D, FpsMonitor, ScanSweep } from "./Effects";
import { ExpertLayer } from "./ExpertLayer";
import { Markers } from "./Markers";
import { MODE_LABEL, hasWebGL, modeChain } from "./modes";
import { buildNav } from "./navigation.ts";
import { assumedWalks, figuresAt } from "./people.ts";
import { reenact } from "./reenact.ts";
import { sortVersions } from "../ui/order.ts";
import { useShownTime } from "./useShownTime.ts";
import { reportError } from "../app/errors";
import { Plan2D } from "./Plan2D";
import { Room } from "./Room";
import { C } from "./palette";
import { ScanMesh, ScanSplat, type Pick } from "./ScanAsset";
import { sourcesFor } from "./sources";
import { TimeLayer } from "./TimeLayer";
import { TimelineBar } from "../timeline/TimelineBar";
import { ALIGN_TARGET_MM, align, type Alignment } from "./umeyama.ts";
import { MM, clockAt, ru, type Vec3 } from "./units.ts";
import "./scene.css";

/** Слои с подписями (drei Html) монтируются после первого кадра: до этого холст ещё не в документе,
 * и первая подпись теряла родителя. */
function AfterFirstFrame({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const id = requestAnimationFrame(() => setReady(true));
    return () => cancelAnimationFrame(id);
  }, []);
  return ready ? <>{children}</> : null;
}

/** Ошибка загрузчика скана по-человечески: без байтов файла и текста парсера. */
function scanError(message: string): string {
  const m = /^Could not load (\S+?):/.exec(message);
  if (!m) return message;
  const file = decodeURIComponent(m[1].split("/").pop() ?? m[1]);
  return /404|Not Found/i.test(message) ? `файл ${file} не найден` : `файл ${file} повреждён или не того формата`;
}

class SceneBoundary extends Component<
  { onError: (msg: string) => void; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: unknown) {
    this.props.onError(scanError(error instanceof Error ? error.message : String(error)));
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

const SOURCE_TYPE: Record<string, string> = {
  photo: "фото",
  video: "видео",
  log: "журнал",
  document: "документ",
  measurement: "замер",
  reference: "справка",
  lab: "лаборатория",
  statement: "показания",
  scan: "скан",
  other: "материал",
};

function SelectedCard({ view }: { view: CaseView }) {
  const c = view.case;
  const id = useScene((s) => sceneIdOf(s.selectedId));
  const select = useScene((s) => s.select);
  // Версии, распечатки и лабораторные результаты живут только на доске: в сцене для них карточки нет.
  if (!id || labelOf(c, id) === id) return null;
  const sources = sourcesFor(c, id);
  return (
    <aside className="scene-card" aria-label="Выбранный объект" key={id}>
      <header>
        <h3>{labelOf(c, id)}</h3>
        <button type="button" className="icon-btn" onClick={() => select(null)} aria-label="Закрыть карточку">
          ×
        </button>
      </header>
      <p className="scene-card-id">{id}</p>
      {sources.length === 0 && <p className="scene-note">Материалов к этому объекту нет.</p>}
      <ul>
        {sources.map((s) => (
          <li key={s.id}>
            <span className="scene-card-source">{s.label}</span>
            <span className="scene-card-meta">
              {SOURCE_TYPE[s.type] ?? s.type}, надёжность <span className="num">{ru(s.reliabilityWeight, 1)}</span>
            </span>
            {s.caveat && <span className="scene-card-caveat">{s.caveat}</span>}
            {s.asset ? (
              <a href={mediaUrl(c.id, s.asset)} target="_blank" rel="noreferrer" data-source-link={s.id}>
                Открыть оригинал
              </a>
            ) : (
              <span className="scene-card-meta">оригинал не приложен</span>
            )}
          </li>
        ))}
      </ul>
    </aside>
  );
}

function AlignmentReport({ a }: { a: Alignment }) {
  return (
    <details className="scene-align">
      <summary>
        Совмещение скана: СКО <span className="num">{ru(a.rmsMm, 1)}</span> мм
        {a.maxMm > ALIGN_TARGET_MM ? ", больше 20 мм: проверьте замеры" : ""}
      </summary>
      <ul>
        {a.residualsMm.map((r) => (
          <li key={r.id} className={r.errorMm > ALIGN_TARGET_MM ? "bad" : ""}>
            {r.id}: {ru(r.errorMm, 1)} мм
          </li>
        ))}
      </ul>
    </details>
  );
}

export function SceneView({ view }: { view: CaseView }) {
  const c = view.case;
  const webgl = useMemo(hasWebGL, []);
  const chain = useMemo(() => modeChain(c, webgl), [c, webgl]);
  const [step, setStep] = useState(0);
  const [failures, setFailures] = useState<string[]>([]);
  const [fps, setFps] = useState<number | null>(null);
  const [pick, setPick] = useState<Pick | null>(null);
  const [resetKey, setResetKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [expertError, setExpertError] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const store = useScene();
  const current = chain[Math.min(step, chain.length - 1)];
  const mode = current.mode;

  const alignment = useMemo(() => {
    try {
      return c.scene.controlPoints.length >= 3
        ? align(c.scene.controlPoints)
        : null;
    } catch {
      return null;
    }
  }, [c]);

  // Каждый режим сбоит не больше одного раза: после смены режима старый холст теряет контекст WebGL,
  // и это событие не должно уронить уже следующий режим.
  const failed = useRef(new Set<string>());
  const fail = useCallback(
    (reason: string) => {
      if (failed.current.has(mode)) return;
      failed.current.add(mode);
      setFailures((f) => [...f, `${MODE_LABEL[mode]}: ${reason}`]);
      const at = chain.findIndex((x) => x.mode === mode);
      setStep((s) => Math.max(s, Math.min(at + 1, chain.length - 1)));
    },
    [chain, mode],
  );

  useEffect(() => {
    failed.current = new Set();
    setStep(0);
    setFailures([]);
    useScene.getState().clearExperts();
  }, [c]);

  useEffect(() => {
    if ((mode === "mesh" || mode === "splat") && !alignment)
      fail("контрольные точки не дают совмещения");
  }, [mode, alignment, fail]);

  useEffect(() => {
    const reasons = [...current.skipped, ...failures];
    store.setActiveMode(mode, reasons.length ? reasons.join("; ") : null);
  }, [mode, current, failures]); // eslint-disable-line react-hooks/exhaustive-deps

  const markers = useMemo(() => evidenceMarkers(c), [c]);
  const nav = useMemo(() => buildNav(c), [c]);
  const clarifications = view.state.clarifications;
  // точки происхождения брызг из расчёта эксперта: голова в момент удара и голова лежащего — там
  const origins = useMemo(() => Object.fromEntries(Object.entries(store.bpa).map(([k, r]) => [k, r.medianMm])) as Record<string, Vec3>, [store.bpa]);
  const shownT = useShownTime();
  const figures = useMemo(() => figuresAt(c, nav, shownT, clarifications, origins), [c, nav, shownT, clarifications, origins]);
  const offscene = observationsNear(c, store.t).filter((o) => !o.positionMm);
  const hypotheses = view.state.hypotheses;
  const hyp = hypotheses.find((h) => h.id === store.selectedHypothesisId) ?? null;
  // механизм, фазы и тайминги события — из физики сервера: без плана версия на сцене не разыгрывается
  const [physics, setPhysics] = useState<PhysicsReport | null>(null);
  useEffect(() => {
    let alive = true;
    api.physics(c.id).then((r) => alive && setPhysics(r), () => alive && setPhysics(null));
    return () => {
      alive = false;
    };
  }, [c.id, hypotheses]);
  const plan = physics?.plans.find((p) => p.hypothesisId === hyp?.id) ?? null;
  // реконструкция версии не должна ронять всю сцену: если расчёт упал, сцена показывает наблюдения, ошибка — в журнал
  const reen = useMemo(() => {
    if (!hyp) return null;
    try {
      return reenact(c, nav, hyp, origins, plan);
    } catch (e) {
      void reportError(e, `reenact ${hyp.id}`);
      return null;
    }
  }, [c, nav, hyp, origins, plan]);
  // плеер замедляется до реального времени там, где кто-то движется: переходы между наблюдениями и событие версии
  const walks = useMemo(() => assumedWalks(c, nav), [c, nav]);
  useEffect(() => {
    const spans: [number, number][] = [...walks.map((w) => [w.from - 1, w.to + 1] as [number, number]), ...(reen?.spans ?? [])];
    store.setSlowSpans(spans.sort((a, b) => a[0] - b[0]));
  }, [walks, reen]); // eslint-disable-line react-hooks/exhaustive-deps
  // Другая версия — плеер встаёт в начало её события (чуть раньше первого движения), камера — на место события.
  // Пересчёт той же версии (пришёл расчёт брызг, обновилась физика) плеер не трогает.
  const shownEvent = useRef<string | null>(null);
  useEffect(() => {
    const ev = reen ? { hypothesisId: reen.hypothesisId, from: eventStart(reen), to: Math.max(...reen.spans.map((s) => s[1]), reen.impactT + 3), impactT: reen.impactT } : null;
    store.setVersionEvent(ev);
    if (ev && ev.hypothesisId !== shownEvent.current) {
      store.setPlaying(false);
      store.setT(ev.from);
      store.focusOn(reen!.view.center, reen!.view.radius, reen!.view.from);
    }
    shownEvent.current = ev?.hypothesisId ?? null;
  }, [reen]); // eslint-disable-line react-hooks/exhaustive-deps
  const playEvent = () => {
    if (!reen) return;
    // камера — на всё место события (удар, падение, куда тело попало); время — чуть раньше первого движения
    store.focusOn(reen.view.center, reen.view.radius, reen.view.from);
    store.setT(eventStart(reen));
    store.setPlaying(true);
  };

  async function loadBpa() {
    setBusy(true);
    setExpertError(null);
    try {
      for (const p of c.patterns) {
        const r = await api.runBpa(c.id, { patternId: p.id });
        if (p.kind === "impact")
          store.setBpa(r.computed as unknown as BpaResult);
        else store.setDrip(r.computed as unknown as DripResult);
      }
    } catch (e) {
      setExpertError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const sceneSel = sceneIdOf(store.selectedId);
  const cardOpen = sceneSel !== null && labelOf(c, sceneSel) !== sceneSel;

  const fullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void rootRef.current?.requestFullscreen?.();
  };

  const scanVisible = mode === "mesh";
  const meshUrl = c.scene.meshAsset ? mediaUrl(c.id, c.scene.meshAsset) : null;
  const splatUrl = c.scene.splatAsset
    ? mediaUrl(c.id, c.scene.splatAsset)
    : null;

  return (
    <div
      className="scene-root"
      ref={rootRef}
      data-mode={mode}
      data-card-open={cardOpen ? "true" : undefined}
      // Что сейчас нарисовано из ответов экспертов: по этим числам сквозной тест проверяет сцену без чтения WebGL.
      data-threads={Object.values(store.bpa).reduce((n, r) => n + r.threads.length, 0)}
      data-drips={Object.keys(store.drips).length}
      // кто сейчас в сцене: «объект:вид:поза» через пробел — для сквозных тестов
      data-people={figures.map((f) => `${f.objectId}:${f.kind}:${f.pose}`).join(" ")}
      // событие выбранной версии: «вид:момент удара, с» (падение, толчок, удар)
      data-event={reen ? `${reen.kind}:${reen.impactT.toFixed(2)}` : undefined}
    >
      {mode === "plan" ? (
        <Plan2D c={c} markers={markers} figures={figures} />
      ) : (
        <Canvas
          key={mode}
          className="scene-canvas"
          dpr={[1, 2]}
          camera={{ fov: 45, near: 0.05, far: 100, position: [7, 5, 7] }}
          onPointerMissed={() => store.select(null)}
          onCreated={({ gl }) => {
            gl.domElement.addEventListener(
              "webglcontextlost",
              () => fail("потерян контекст WebGL"),
              { once: true },
            );
          }}
        >
          <color attach="background" args={[C.bg]} />
          <ambientLight intensity={0.55} />
          <directionalLight position={[4, 6, 5]} intensity={1.1} />
          <CameraRig c={c} resetKey={resetKey} />
          <FpsMonitor
            onFps={setFps}
            onLow={() =>
              mode !== "primitives" && fail("меньше 20 кадров/с дольше 3 с")
            }
          />
          <group scale={MM}>
            <Room c={c} primitives={mode === "primitives"} />
            {alignment && (mode === "mesh" || mode === "splat") && (
              <SceneBoundary onError={fail}>
                <Suspense fallback={null}>
                  {meshUrl && (
                    <ScanMesh
                      url={meshUrl}
                      a={alignment}
                      visible={scanVisible}
                      onPick={setPick}
                    />
                  )}
                  {mode === "splat" && splatUrl && (
                    <ScanSplat url={splatUrl} a={alignment} onError={fail} />
                  )}
                </Suspense>
              </SceneBoundary>
            )}
            <AfterFirstFrame>
              <Markers markers={markers} />
              <ExpertLayer c={c} />
              <TimeLayer c={c} nav={nav} figures={figures} hypotheses={hypotheses} reen={reen} />
            </AfterFirstFrame>
            <BoardThreads3D c={c} stateThreads={view.state.threads} />
            <ScanSweep c={c} />
          </group>
        </Canvas>
      )}

      <div className="letterbox" data-on={store.cinema && mode !== "plan"} aria-hidden="true">
        <i />
        <i />
      </div>

      <div className="scene-hud top-left">
        <span className="scene-mode" title={store.modeReason ?? ""} data-testid="scene-mode">
          <span>{MODE_LABEL[mode]}</span>
          {/* частота кадров — только когда она мешает смотреть */}
          {fps !== null && fps < 30 && mode !== "plan" && <span className="num muted">{Math.round(fps)} кадров/с</span>}
        </span>
        {store.modeReason && <span className="scene-note">{store.modeReason}</span>}
        {alignment && mode !== "primitives" && mode !== "plan" && <AlignmentReport a={alignment} />}
      </div>

      <div className="scene-hud top-right" role="toolbar" aria-label="Сцена">
        {c.patterns.length > 0 && (
          <button type="button" className="btn btn--primary" onClick={loadBpa} disabled={busy} aria-busy={busy} data-testid="load-bpa">
            {busy ? "Считаю…" : "Нити брызг"}
          </button>
        )}
        <label className="toggle">
          <input type="checkbox" checked={store.showBoardThreads} onChange={store.toggleBoardThreads} />
          <span>Нити в 3D</span>
        </label>
        <button type="button" className="btn" onClick={() => setResetKey((k) => k + 1)}>
          Обзор
        </button>
        <button type="button" className="btn btn--icon" onClick={fullscreen} data-testid="fullscreen" aria-label="На весь экран" title="На весь экран">
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.4">
            <path d="M1.5 5.5v-4h4M10.5 1.5h4v4M14.5 10.5v4h-4M5.5 14.5h-4v-4" />
          </svg>
        </button>
        {expertError && (
          <span className="scene-error" role="alert">
            Эксперт не ответил: {expertError}
          </span>
        )}
      </div>

      <div className="scene-hud bottom">
        <TimelineBar c={c}>
          <label className="scene-version">
            <span>Версия</span>
            <select value={store.selectedHypothesisId ?? ""} onChange={(e) => store.selectHypothesis(e.target.value || null)}>
              <option value="">не показывать</option>
              {sortVersions(hypotheses).map((h) => (
                <option key={h.id} value={h.id}>
                  {h.id}: {h.title}
                </option>
              ))}
            </select>
          </label>
          {reen && (
            <button type="button" className="btn" onClick={playEvent} title={reen.summary} data-testid="play-event">
              ▶ Событие версии
            </button>
          )}
        </TimelineBar>
        {offscene.length > 0 && (
          <div className="offscene" data-testid="offscene">
            <span>Вне сцены:</span>
            {offscene.map((o) => (
              <button key={o.obs.id} type="button" className="link" onClick={() => store.select(o.obs.objectId)}>
                {o.label.split(",")[0]} — {o.placeLabel}, {clockAt(c.startClock, o.obs.t as number)}
              </button>
            ))}
          </div>
        )}
        {pick && (
          <div className="scene-note num" data-testid="pick">
            Точка в координатах дела: ({pick.roomMm.map((v) => Math.round(v)).join(", ")}) мм; в координатах скана: (
            {pick.scan.map((v) => ru(v, 3)).join("; ")})
          </div>
        )}
      </div>

      <SelectedCard view={view} />
    </div>
  );
}

/** Начало события версии на плеере: за 2 с до первого движения. */
function eventStart(r: { spans: [number, number][]; impactT: number }): number {
  return Math.max(0, Math.min(r.impactT, ...r.spans.map((s) => s[0])) - 2);
}
