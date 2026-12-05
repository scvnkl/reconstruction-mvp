// 3D-сцена дела: режимы с автоматическим переходом при сбоях, метки улик, нити брызг, люди по времени, призраки версий.
// Время, фигуры и событие версии считает раздел «Место происшествия» (useReconstruction) — общие с планом.
// Плеер, слои и карточка объекта живут в разделе и в контекстной панели; здесь — только холст и «Общий вид».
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
import { mediaUrl } from "../api/client";
import { useScene } from "../state/scene";
import type { CaseView } from "../types/generated";
import { evidenceMarkers } from "./caseGeometry.ts";
import { AfterFirstFrame } from "./AfterFirstFrame";
import { CameraRig } from "./CameraRig";
import { BoardThreads3D, FpsMonitor, ScanSweep } from "./Effects";
import { ExpertLayer } from "./ExpertLayer";
import { showOnPlan } from "../workspace/placeSwitch";
import { Markers } from "./Markers";
import { PersonLabels } from "./PersonLabels";
import { MODE_LABEL, hasWebGL, modeChain } from "./modes";
import { Plan2D } from "./Plan2D";
import { Room } from "./Room";
import { SimLayer } from "./SimLayer";
import { movedIds } from "./simPose.ts";
import { useSim } from "../state/sim";
import { C } from "./palette";
import { ScanMesh, ScanSplat, type Pick } from "./ScanAsset";
import { TimeLayer } from "./TimeLayer";
import { ALIGN_TARGET_MM, align, type Alignment } from "./umeyama.ts";
import { MM, ru } from "./units.ts";
import type { Reconstruction } from "./useReconstruction";
import "./scene.css";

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

export function AlignmentReport({ a }: { a: Alignment }) {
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

/**
 * active — сцену видно (вид «3D» открыт): выбранная метка участвует в переходе «План ↔ 3D», меряется частота кадров.
 * live — холст рисует кадры; перед переходом в 3D сцену «прогревают» скрытой, чтобы метки уже стояли на местах.
 */
export function SceneView({ view, rec, active = true, live = active }: { view: CaseView; rec: Reconstruction; active?: boolean; live?: boolean }) {
  const c = view.case;
  const webgl = useMemo(hasWebGL, []);
  const chain = useMemo(() => modeChain(c, webgl), [c, webgl]);
  const [step, setStep] = useState(0);
  const [failures, setFailures] = useState<string[]>([]);
  const [pick, setPick] = useState<Pick | null>(null);
  const [resetKey, setResetKey] = useState(0);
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
  // сценарий с предметами этого дела: его предметы рисует SimLayer, в комнате они скрыты
  const simResult = useSim((s) => (s.caseId === c.id ? s.result : null));
  const simHidden = useMemo(() => movedIds(simResult), [simResult]);
  const { figures, actors, ghost, reen, nav } = rec;
  const everyone = useMemo(() => [...figures, ...actors, ...(ghost ? [ghost] : [])], [figures, actors, ghost]);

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
      // Что сейчас нарисовано из ответов экспертов: по этим числам сквозной тест проверяет сцену без чтения WebGL.
      data-threads={Object.values(store.bpa).reduce((n, r) => n + r.threads.length, 0)}
      data-drips={Object.keys(store.drips).length}
      // кто сейчас в сцене: «объект:вид:поза» через пробел — для сквозных тестов
      data-people={everyone.map((f) => `${f.objectId}:${f.kind}:${f.pose}`).join(" ")}
      // событие выбранной версии: «вид:момент удара, с» (падение, толчок, удар)
      data-event={reen ? `${reen.kind}:${reen.impactT.toFixed(2)}` : undefined}
    >
      {mode === "plan" ? (
        <Plan2D c={c} markers={markers} figures={store.layers.people ? everyone : []} />
      ) : (
        <Canvas
          key={mode}
          className="scene-canvas"
          dpr={[1, 2]}
          camera={{ fov: 45, near: 0.05, far: 100, position: [7, 5, 7] }}
          frameloop={live ? "always" : "never"}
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
          <CameraRig c={c} resetKey={resetKey} live={live} />
          {/* частоту меряем только у видимой сцены: скрытая не рисует кадры, и её «медленность» ложная */}
          {active && live && (
            <FpsMonitor
              onFps={(f) => {
                const v = f < 30 ? Math.round(f) : null;
                if (useScene.getState().fps !== v) useScene.getState().setFps(v);
              }}
              onLow={() => mode !== "primitives" && fail("меньше 20 кадров/с дольше 3 с")}
            />
          )}
          <group scale={MM}>
            <Room c={c} primitives={mode === "primitives"} hidden={simHidden} />
            {simResult && <SimLayer c={c} result={simResult} />}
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
              <Markers c={c} markers={markers} active={active} onPlan={showOnPlan} />
              {store.layers.bpa && <ExpertLayer c={c} />}
              {store.layers.people && <TimeLayer c={c} nav={nav} figures={figures} actors={actors} ghost={ghost} reen={reen} />}
              {store.layers.people && <PersonLabels />}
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

      {/* режим и его причина — в «Слоях» раздела; здесь — для подсказки и сквозных тестов */}
      <span className="visually-hidden" title={store.modeReason ?? ""} data-testid="scene-mode">
        {MODE_LABEL[mode]}
      </span>

      {mode === "plan" && (
        <p className="scene-hud top-left scene-note" data-testid="scene-fallback">
          Объёмная сцена недоступна{store.modeReason ? `: ${store.modeReason}` : ""}. Показан план сверху.
        </p>
      )}

      <div className="scene-hud top-right" role="toolbar" aria-label="Камера">
        <button type="button" className="btn btn--quiet-dark" onClick={() => setResetKey((k) => k + 1)} data-testid="scene-overview">
          Общий вид
        </button>
        <button type="button" className="btn btn--quiet-dark btn--icon" onClick={fullscreen} data-testid="fullscreen" aria-label="На весь экран" title="На весь экран">
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.4">
            <path d="M1.5 5.5v-4h4M10.5 1.5h4v4M14.5 10.5v4h-4M5.5 14.5h-4v-4" />
          </svg>
        </button>
      </div>

      {alignment && mode !== "primitives" && mode !== "plan" && (
        <div className="scene-hud bottom-left">
          <AlignmentReport a={alignment} />
        </div>
      )}
      {pick && (
        <div className="scene-hud bottom-left scene-note num" data-testid="pick">
          Точка в координатах дела: ({pick.roomMm.map((v) => Math.round(v)).join(", ")}) мм; в координатах скана: (
          {pick.scan.map((v) => ru(v, 3)).join("; ")})
        </div>
      )}

    </div>
  );
}
