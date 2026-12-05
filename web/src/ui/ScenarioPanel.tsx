// «Сценарий» (задание 23): что сделали с предметами — подвинули, бросили, опрокинули — и когда. Шаги собирает человек
// (или предлагает ИИ: такой сценарий приходит со статусом «предложен» и принимается человеком). Расчёт — на сервере
// (POST /simulate): путь, силы, скорости, во что упрётся и куда упадёт. Здесь — только поля, ответ и показ на плеере.
import { useEffect, useMemo } from "react";
import { api } from "../api/client";
import { navigate } from "../app/navigate";
import { formatLength } from "../app/regions.ts";
import { simWindow, planPath } from "../scene/simPose.ts";
import { usePlacing } from "../state/edit";
import { usePrefs } from "../state/prefs.ts";
import { useScene } from "../state/scene";
import { STEP_KIND, atClock, blankScenario, fromClock, nextId, stepReady, useSim, type StepKind } from "../state/sim";
import { useWorkspace } from "../state/workspace";
import type { Case, CaseState, Scenario, ScenarioStep, SimCheck, SimStep, SimulationResult } from "../types/generated";
import { switchPlaceView } from "../workspace/placeSwitch";
import { FIXED } from "../workspace/furniture";
import type { Tone } from "./labels";
import { Status } from "./Status";

type OnState = (fn: (s: CaseState) => CaseState) => void;

const VERDICT: Record<SimulationResult["verdict"], [Tone, string]> = {
  consistent: ["ok", "согласуется с физикой"],
  gaps: ["unknown", "есть пробелы"],
  inconsistent: ["bad", "противоречит физике"],
};
const CHECK: Record<SimCheck["status"], [Tone, string]> = {
  supported: ["ok", "да"],
  unknown: ["unknown", "не ясно"],
  contradicted: ["bad", "нет"],
};
const STATUS: Record<Scenario["status"], string> = { proposed: "предложен, ждёт решения", confirmed: "принят", rejected: "отклонён" };

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Что можно двигать: мебель (кроме дверей и окон) и предметы с точкой на плане. */
function things(c: Case) {
  return [
    ...c.furniture.filter((f) => !FIXED.has(f.model ?? "")).map((f) => ({ id: f.id, label: f.label, group: "Мебель" })),
    ...c.objects.filter((o) => o.kind === "item" && o.pointMm).map((o) => ({ id: o.id, label: o.label, group: "Предметы" })),
  ];
}

/** Куда: мебель, предметы, проёмы. */
function targets(c: Case, self: string) {
  return [
    ...c.furniture.filter((f) => f.id !== self && f.model !== "window").map((f) => ({ id: f.id, label: f.label })),
    ...c.objects.filter((o) => o.kind === "item" && o.pointMm && o.id !== self).map((o) => ({ id: o.id, label: o.label })),
    ...c.openings.filter((o) => o.anchorMm).map((o) => ({ id: o.id, label: o.label })),
  ];
}

const nameIn = (c: Case, id: string | null) =>
  !id ? "" : (c.furniture.find((f) => f.id === id)?.label ?? c.objects.find((o) => o.id === id)?.label ?? c.openings.find((o) => o.id === id)?.label ?? id);

const TARGET_PROMPT: Record<StepKind, string> = { move: "куда подвинули", throw: "куда бросили", topple: "в какую сторону упал" };

export function ScenarioPanel({ c, state, onState }: { c: Case; state: CaseState; onState: OnState }) {
  const sim = useSim();
  const region = usePrefs((s) => s.region);
  const saved = state.scenarios ?? [];
  // другое дело — свой черновик
  useEffect(() => {
    if (useSim.getState().caseId !== c.id) useSim.getState().reset(c.id, blankScenario(nextNumber(saved)));
  }, [c.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const list = useMemo(() => things(c), [c]);
  const draft = sim.caseId === c.id ? sim.draft : blankScenario();
  const steps = [...draft.steps].sort((a, b) => a.atS - b.atS);
  const ready = steps.length > 0 && steps.every(stepReady);
  const result = sim.caseId === c.id ? sim.result : null;
  const isSaved = saved.some((s) => s.id === draft.id && JSON.stringify(s) === JSON.stringify(draft));

  async function run() {
    const st = useSim.getState();
    st.setBusy(true);
    st.setError(null);
    try {
      st.setResult(await api.simulate(c.id, st.draft));
    } catch (e) {
      st.setError(errText(e));
    } finally {
      useSim.getState().setBusy(false);
    }
  }

  async function save(next: Scenario = useSim.getState().draft) {
    const st = useSim.getState();
    st.setError(null);
    try {
      const out = await api.saveScenario(c.id, next);
      onState((s) => ({ ...s, scenarios: [...(s.scenarios ?? []).filter((x) => x.id !== out.id), out] }));
      if (out.id === st.draft.id) useSim.setState({ draft: out });
    } catch (e) {
      st.setError(errText(e));
    }
  }

  async function remove(id: string) {
    try {
      await api.deleteScenario(c.id, id);
      onState((s) => ({ ...s, scenarios: (s.scenarios ?? []).filter((x) => x.id !== id) }));
      if (useSim.getState().draft.id === id) useSim.getState().reset(c.id, blankScenario(nextNumber(saved.filter((x) => x.id !== id))));
    } catch (e) {
      useSim.getState().setError(errText(e));
    }
  }

  function show(r: SimulationResult) {
    const win = simWindow(r);
    if (!win) return;
    const w = useWorkspace.getState();
    if (w.section !== "place") navigate({ section: "place" }, "push");
    const scene = useScene.getState();
    // камера — на всё место событий: пути всех предметов
    const pts = [...new Set(r.steps.map((s) => s.objectId))].flatMap((id) => planPath(r.steps, id));
    if (pts.length) {
      const xs = pts.map((p) => p[0]);
      const zs = pts.map((p) => p[1]);
      const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
      const cz = (Math.min(...zs) + Math.max(...zs)) / 2;
      scene.focusOn([cx, 700, cz], Math.max(1800, Math.hypot(Math.max(...xs) - cx, Math.max(...zs) - cz) + 1500));
    }
    useSim.getState().setStopAt(win[1]);
    scene.setT(Math.max(0, win[0] - 1));
    scene.setPlaying(true);
  }

  return (
    <div className="sc" data-testid="scenario-panel">
      <h3 id="inspector-title" tabIndex={-1}>
        Что сделали с предметами
      </h3>
      <p className="muted sc-intro">
        Подвинули, бросили, опрокинули — по шагам и по времени. Путь, силу, скорость и куда предмет упадёт считает сервер; каждый шаг видит
        обстановку после предыдущего.
      </p>

      {saved.length > 0 && (
        <section className="ins-block">
          <h4>Сохранённые сценарии ({saved.length})</h4>
          <ul className="ins-list sc-saved" data-testid="scenario-saved">
            {saved.map((s) => (
              <li key={s.id} data-scenario={s.id} data-status={s.status}>
                <button type="button" className="ins-link" onClick={() => useSim.getState().reset(c.id, s)} data-testid="scenario-open">
                  {s.title}
                </button>
                <span className="muted">
                  {" "}
                  — шагов: {s.steps.length}
                  {s.origin === "ai" ? `, от ИИ, ${STATUS[s.status]}` : s.status !== "confirmed" ? `, ${STATUS[s.status]}` : ""}
                </span>
                {s.origin === "ai" && s.status === "proposed" && (
                  <span className="sc-decide">
                    <button type="button" className="btn btn--line" onClick={() => void save({ ...s, status: "confirmed" })} data-testid="scenario-accept">
                      Принять
                    </button>
                    <button type="button" className="btn btn--quiet" onClick={() => void save({ ...s, status: "rejected" })} data-testid="scenario-reject">
                      Отклонить
                    </button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="ins-block sc-draft">
        <label className="edit-field">
          <span>Название</span>
          <input
            type="text"
            value={draft.title}
            maxLength={200}
            onChange={(e) => useSim.getState().setDraft((d) => ({ ...d, title: e.target.value }))}
            data-testid="scenario-title"
          />
        </label>
        {draft.origin === "ai" && (
          <p className="sc-ai" data-testid="scenario-ai">
            Сценарий предложил ИИ: {STATUS[draft.status]}. Числа в нём посчитал сервер, а не модель.
          </p>
        )}
        <ol className="sc-steps" data-testid="scenario-steps">
          {steps.map((s, i) => (
            <StepRow key={s.id} c={c} s={s} n={i + 1} open={sim.openStep === s.id} res={result?.steps.find((r) => r.stepId === s.id) ?? null} region={region} />
          ))}
        </ol>
        <AddStep list={list} />
        {sim.error && (
          <p className="edit-error" role="alert" data-testid="scenario-error">
            {sim.error}
          </p>
        )}
        <div className="ins-actions">
          <button type="button" className="btn btn--accent" disabled={!ready || sim.busy} onClick={() => void run()} data-testid="scenario-run">
            {sim.busy ? "Считаю…" : result && !sim.stale ? "Пересчитать" : "Рассчитать"}
          </button>
          {result && !sim.stale && (
            <button type="button" className="btn btn--line" onClick={() => show(result)} data-testid="scenario-show">
              ▶ Показать
            </button>
          )}
          <button type="button" className="btn btn--line" disabled={!steps.length || isSaved || !draft.title.trim()} onClick={() => void save()} data-testid="scenario-save">
            {isSaved ? "Сохранён" : "Сохранить"}
          </button>
          {saved.some((s) => s.id === draft.id) && (
            <button type="button" className="btn btn--quiet btn--danger" onClick={() => void remove(draft.id)} data-testid="scenario-delete">
              Удалить
            </button>
          )}
          <button
            type="button"
            className="btn btn--quiet"
            onClick={() => useSim.getState().reset(c.id, blankScenario(nextNumber(saved)))}
            data-testid="scenario-new"
          >
            Новый
          </button>
        </div>
        {!ready && steps.length > 0 && <p className="muted sc-hint">У каждого шага нужна цель: точка на плане или предмет.</p>}
        {sim.stale && <p className="muted sc-hint">Шаги изменились после расчёта — пересчитайте.</p>}
      </section>

      {result && !sim.stale && (
        <section className="ins-block sc-result" data-testid="scenario-result" data-verdict={result.verdict}>
          <h4>Итог расчёта</h4>
          <p>
            <Status tone={VERDICT[result.verdict][0]} text={VERDICT[result.verdict][1]} />
          </p>
          <p>{result.summary}</p>
        </section>
      )}
    </div>
  );
}

function nextNumber(saved: Scenario[]): number {
  const id = nextId("sc", saved.map((s) => s.id));
  return Number(id.slice(2));
}

function AddStep({ list }: { list: { id: string; label: string; group: string }[] }) {
  const add = (kind: StepKind, objectId: string) => {
    const steps = useSim.getState().draft.steps;
    const t = useScene.getState().t;
    // новый шаг — в момент плеера или через 5 с после последнего
    const at = t ?? (steps.length ? Math.max(...steps.map((s) => s.atS)) + 5 : 0);
    useSim.getState().addStep(kind, objectId, Math.max(0, Math.round(at)));
  };
  if (!list.length) return <p className="muted">В деле нет предметов, которые можно двигать.</p>;
  return (
    <form
      className="sc-add"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        add(f.get("kind") as StepKind, String(f.get("object")));
      }}
      data-testid="scenario-add"
    >
      <label className="edit-field">
        <span>Предмет</span>
        <select name="object" defaultValue={list[0].id} data-testid="scenario-add-object">
          {["Мебель", "Предметы"].map((g) => (
            <optgroup key={g} label={g}>
              {list
                .filter((x) => x.group === g)
                .map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.label}
                  </option>
                ))}
            </optgroup>
          ))}
        </select>
      </label>
      <label className="edit-field">
        <span>Что сделали</span>
        <select name="kind" defaultValue="move" data-testid="scenario-add-kind">
          {(Object.keys(STEP_KIND) as StepKind[]).map((k) => (
            <option key={k} value={k}>
              {STEP_KIND[k]}
            </option>
          ))}
        </select>
      </label>
      <button type="submit" className="btn btn--line" data-testid="scenario-add-step">
        Добавить шаг
      </button>
    </form>
  );
}

function StepRow({ c, s, n, open, res, region }: { c: Case; s: ScenarioStep; n: number; open: boolean; res: SimStep | null; region: Parameters<typeof formatLength>[1] }) {
  const st = useSim.getState();
  const label = nameIn(c, s.objectId);
  const people = c.objects.filter((o) => o.kind === "person");
  const aim = useMemo(() => targets(c, s.objectId), [c, s.objectId]);
  const picking = usePlacing((p) => p.placing?.mode === "target" && p.placing.stepId === s.id);
  const where = s.toMm ? `точка ${formatLength(s.toMm[0], region)} вправо, ${formatLength(s.toMm[1], region)} вниз` : s.toId ? `к «${nameIn(c, s.toId)}»` : "цель не выбрана";
  const pickOnPlan = () => {
    const w = useWorkspace.getState();
    if (w.section !== "place") navigate({ section: "place", view: "plan" }, "push");
    else if (w.placeView !== "plan") void switchPlaceView("plan");
    usePlacing.getState().start({ mode: "target", stepId: s.id, label: `${TARGET_PROMPT[s.kind]} «${label}»` });
  };
  return (
    <li className="sc-step" data-step={s.id} data-verdict={res?.verdict} data-open={open || undefined}>
      <button type="button" className="sc-step-head" aria-expanded={open} onClick={() => st.setOpenStep(open ? null : s.id)} data-testid="scenario-step">
        <span className="num sc-n">{n}</span>
        <span className="sc-what">
          <b>{label}</b> — {STEP_KIND[s.kind]}
          <small className="muted">
            в {atClock(c.startClock, s.atS)}, {where}
          </small>
        </span>
        {res && <Status tone={VERDICT[res.verdict][0]} text={VERDICT[res.verdict][1]} />}
      </button>
      {open && (
        <div className="sc-step-body">
          <div className="edit-row">
            <label className="edit-field">
              <span>Что сделали</span>
              <select value={s.kind} onChange={(e) => st.patchStep(s.id, { kind: e.target.value as StepKind, byId: null, fromMm: null, yawDeg: null })} data-testid="step-kind">
                {(Object.keys(STEP_KIND) as StepKind[]).map((k) => (
                  <option key={k} value={k}>
                    {STEP_KIND[k]}
                  </option>
                ))}
              </select>
            </label>
            <label className="edit-field edit-field--num">
              <span>Когда</span>
              <input
                type="text"
                inputMode="numeric"
                defaultValue={atClock(c.startClock, s.atS)}
                key={s.atS}
                onBlur={(e) => {
                  const v = fromClock(c.startClock, e.target.value);
                  if (v === null) return void (e.target.value = atClock(c.startClock, s.atS));
                  st.patchStep(s.id, { atS: v });
                }}
                aria-label="Время шага, ЧЧ:ММ:СС"
                data-testid="step-time"
              />
            </label>
          </div>
          <label className="edit-field">
            <span>{TARGET_PROMPT[s.kind]}</span>
            <select
              value={s.toId ?? (s.toMm ? "@point" : "")}
              onChange={(e) => (e.target.value === "@point" ? pickOnPlan() : st.patchStep(s.id, { toId: e.target.value || null, toMm: null }))}
              data-testid="step-target"
            >
              <option value="">не выбрано</option>
              <option value="@point">{s.toMm ? where : "точка на плане…"}</option>
              {aim.map((x) => (
                <option key={x.id} value={x.id}>
                  к «{x.label}»
                </option>
              ))}
            </select>
          </label>
          <div className="ins-actions">
            <button type="button" className="btn btn--line" aria-pressed={picking} onClick={pickOnPlan} data-testid="step-pick">
              Указать на плане
            </button>
          </div>
          {s.kind === "throw" && (
            <label className="edit-field">
              <span>Кто бросил</span>
              <select value={s.byId ?? ""} onChange={(e) => st.patchStep(s.id, { byId: e.target.value || null })} data-testid="step-by">
                <option value="">не известно — с места предмета на высоте руки</option>
                {people.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          {s.kind === "move" && (
            <label className="edit-field edit-field--num">
              <span>Поворот в конце, градусы (пусто — как был)</span>
              <input
                type="text"
                inputMode="decimal"
                defaultValue={s.yawDeg ?? ""}
                key={String(s.yawDeg)}
                onBlur={(e) => {
                  const raw = e.target.value.trim().replace(",", ".");
                  const v = raw === "" ? null : Number(raw);
                  if (v !== null && (!Number.isFinite(v) || v < -180 || v > 180)) return void (e.target.value = String(s.yawDeg ?? ""));
                  st.patchStep(s.id, { yawDeg: v });
                }}
                data-testid="step-yaw"
              />
            </label>
          )}
          <div className="ins-actions">
            <button type="button" className="btn btn--quiet btn--danger" onClick={() => st.removeStep(s.id)} data-testid="step-remove">
              Убрать шаг
            </button>
          </div>
        </div>
      )}
      {res && <StepResult res={res} />}
    </li>
  );
}

function StepResult({ res }: { res: SimStep }) {
  return (
    <div className="sc-res" data-testid="step-result">
      <p>{res.summary}</p>
      <ul className="sc-checks">
        {res.checks.map((k) => (
          <li key={k.id} data-check={k.id} data-status={k.status}>
            <Status tone={CHECK[k.status][0]} text={CHECK[k.status][1]} />
            <span>
              <b>{k.label}.</b> {k.reason}
            </span>
          </li>
        ))}
      </ul>
      {res.notes.length > 0 && (
        <ul className="sc-notes">
          {res.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
