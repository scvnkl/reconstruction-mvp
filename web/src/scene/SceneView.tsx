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
import { useScene } from "../state/scene";
import type { BpaResult, CaseView, DripResult } from "../types/generated";
import { evidenceMarkers, labelOf, observationsNear } from "./caseGeometry.ts";
import { CameraRig } from "./CameraRig";
import { BoardThreads3D, FpsMonitor, ScanSweep } from "./Effects";
import { ExpertLayer } from "./ExpertLayer";
import { Markers } from "./Markers";
import { MODE_LABEL, hasWebGL, modeChain } from "./modes";
import { Plan2D } from "./Plan2D";
import { Room } from "./Room";
import { ScanMesh, ScanSplat, type Pick } from "./ScanAsset";
import { sourcesFor } from "./sources";
import { TimeLayer } from "./TimeLayer";
import { ALIGN_TARGET_MM, align, type Alignment } from "./umeyama.ts";
import { MM, clockAt, ru } from "./units.ts";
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

class SceneBoundary extends Component<
  { onError: (msg: string) => void; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: unknown) {
    this.props.onError(error instanceof Error ? error.message : String(error));
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

function SelectedCard({ view }: { view: CaseView }) {
  const c = view.case;
  const id = useScene((s) => s.selectedId);
  const select = useScene((s) => s.select);
  if (!id) return null;
  const sources = sourcesFor(c, id);
  return (
    <aside className="scene-card" aria-label="Выбранный объект">
      <header>
        <strong>{labelOf(c, id)}</strong>
        <button
          type="button"
          className="ghost-btn"
          onClick={() => select(null)}
          aria-label="Закрыть"
        >
          ×
        </button>
      </header>
      <div className="muted">{id}</div>
      {sources.length === 0 && (
        <p className="muted">Материалов к этому объекту нет.</p>
      )}
      <ul>
        {sources.map((s) => (
          <li key={s.id}>
            <span>{s.label}</span>
            {s.caveat && <em> — {s.caveat}</em>}
            <div className="muted">надёжность {ru(s.reliabilityWeight, 1)}</div>
            {s.asset ? (
              <a
                href={mediaUrl(c.id, s.asset)}
                target="_blank"
                rel="noreferrer"
                data-source-link={s.id}
              >
                Открыть оригинал
              </a>
            ) : (
              <span className="muted">оригинал не приложен</span>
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
        Совмещение скана: СКО {ru(a.rmsMm, 1)} мм
        {a.maxMm > ALIGN_TARGET_MM ? " — больше 20 мм, проверьте замеры" : ""}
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
  const offscene = observationsNear(c, store.t).filter((o) => !o.positionMm);
  const hypotheses = view.state.hypotheses;
  const maxT =
    c.durationS ??
    Math.max(3600, ...c.observations.map((o) => (o.t ?? 0) + 600));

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
    <div className="scene-root" ref={rootRef} data-mode={mode}>
      {mode === "plan" ? (
        <Plan2D c={c} markers={markers} />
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
          <color attach="background" args={["#070b12"]} />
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
              <TimeLayer c={c} hypotheses={hypotheses} />
            </AfterFirstFrame>
            <BoardThreads3D c={c} stateThreads={view.state.threads} />
            <ScanSweep c={c} />
          </group>
        </Canvas>
      )}

      <div className="scene-hud top-left">
        <span
          className="scene-mode"
          title={store.modeReason ?? ""}
          data-testid="scene-mode"
        >
          {MODE_LABEL[mode]}
          {fps !== null && mode !== "plan" && (
            <span className="muted"> · {Math.round(fps)} кадров/с</span>
          )}
        </span>
        {store.modeReason && (
          <span className="muted small">{store.modeReason}</span>
        )}
        {alignment && mode !== "primitives" && mode !== "plan" && (
          <AlignmentReport a={alignment} />
        )}
      </div>

      <div className="scene-hud top-right">
        {c.patterns.length > 0 && (
          <button
            type="button"
            onClick={loadBpa}
            disabled={busy}
            data-testid="load-bpa"
          >
            {busy ? "Считаю…" : "Нити брызг"}
          </button>
        )}
        <label className="check">
          <input
            type="checkbox"
            checked={store.showBoardThreads}
            onChange={store.toggleBoardThreads}
          />{" "}
          Нити доски в 3D
        </label>
        <button type="button" onClick={() => setResetKey((k) => k + 1)}>
          Обзор
        </button>
        <button type="button" onClick={fullscreen} data-testid="fullscreen">
          Сцена на весь экран
        </button>
        {expertError && <span className="error">Эксперт: {expertError}</span>}
      </div>

      <div className="scene-hud bottom-left">
        <label>
          Момент{" "}
          <input
            type="range"
            min={0}
            max={maxT}
            step={30}
            value={store.t ?? 0}
            onChange={(e) => store.setT(Number(e.target.value))}
            aria-label="Момент времени"
          />{" "}
          <strong>
            {store.t === null ? "не выбран" : clockAt(c.startClock, store.t)}
          </strong>
        </label>
        <label>
          Версия{" "}
          <select
            value={store.selectedHypothesisId ?? ""}
            onChange={(e) => store.selectHypothesis(e.target.value || null)}
          >
            <option value="">— не показывать</option>
            {hypotheses.map((h) => (
              <option key={h.id} value={h.id}>
                {h.id}: {h.title}
              </option>
            ))}
          </select>
        </label>
        {offscene.length > 0 && (
          <div className="offscene" data-testid="offscene">
            Вне сцены:{" "}
            {offscene.map((o) => (
              <button
                key={o.obs.id}
                type="button"
                className="link"
                onClick={() => store.select(o.obs.objectId)}
              >
                {o.label.split(",")[0]} — {o.placeLabel},{" "}
                {clockAt(c.startClock, o.obs.t as number)}
              </button>
            ))}
          </div>
        )}
        {pick && (
          <div className="muted small" data-testid="pick">
            Точка: дело ({pick.roomMm.map((v) => Math.round(v)).join(", ")}) мм
            · скан ({pick.scan.map((v) => ru(v, 3)).join("; ")})
          </div>
        )}
      </div>

      <SelectedCard view={view} />
    </div>
  );
}
