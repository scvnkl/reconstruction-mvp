// Сценарий событий с предметами (задание 23): черновик шагов, расчёт сервера и что показывать на плане и в сцене.
// Числа (траектории, силы, скорости) считает сервер (POST /simulate); здесь — только черновик и последний ответ.
// Черновик живёт, пока открыто дело: сохранённые сценарии лежат в состоянии дела (state.scenarios).
import { create } from "zustand";
import type { Scenario, ScenarioStep, SimulationResult } from "../types/generated";

export type StepKind = ScenarioStep["kind"];

export const STEP_KIND: Record<StepKind, string> = { move: "подвинули", throw: "бросили", topple: "опрокинули" };

const blankStep = (id: string, kind: StepKind, objectId: string, atS: number): ScenarioStep => ({
  id, kind, objectId, atS, toMm: null, toId: null, fromMm: null, fromId: null, yawDeg: null, byId: null, note: null,
});

export function blankScenario(n = 1): Scenario {
  return { id: `sc${n}`, title: `Сценарий ${n}`, hypothesisId: null, origin: "human", status: "confirmed", steps: [] };
}

/** Следующий свободный id вида prefixN. */
export function nextId(prefix: string, taken: string[]): string {
  let n = 1;
  while (taken.includes(`${prefix}${n}`)) n += 1;
  return `${prefix}${n}`;
}

const secOf = (clock: string) => {
  const [h, m, sec = "0"] = clock.split(":");
  return Number(h) * 3600 + Number(m) * 60 + Number(sec);
};

/** Время шага для поля «в ЧЧ:ММ:СС»: startClock + atS. */
export function atClock(startClock: string, t: number): string {
  const total = (((secOf(startClock) + Math.round(t)) % 86400) + 86400) % 86400;
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(Math.floor(total / 3600))}:${p(Math.floor((total % 3600) / 60))}:${p(total % 60)}`;
}

/** «ЧЧ:ММ(:СС)» → секунды от startClock (после полуночи — следующие сутки); null — не время. */
export function fromClock(startClock: string, value: string): number | null {
  if (!/^\d{1,2}:\d{2}(:\d{2})?$/.test(value.trim())) return null;
  const v = secOf(value.trim());
  if (!Number.isFinite(v) || v >= 86400) return null;
  return (((v - secOf(startClock)) % 86400) + 86400) % 86400;
}

/** Шаг готов к расчёту: есть цель — точка на плане или ссылка. */
export const stepReady = (s: ScenarioStep) => s.toMm !== null || s.toId !== null;

interface SimStore {
  caseId: string | null;
  draft: Scenario;
  /** Ответ сервера на черновик; stale — черновик поменяли после расчёта. */
  result: SimulationResult | null;
  stale: boolean;
  busy: boolean;
  error: string | null;
  /** Шаг, раскрытый для правки. */
  openStep: string | null;
  /** «Показать»: плеер остановится в конце сценария. */
  stopAt: number | null;
  setStopAt: (t: number | null) => void;
  reset: (caseId: string | null, draft?: Scenario) => void;
  setDraft: (fn: (d: Scenario) => Scenario) => void;
  addStep: (kind: StepKind, objectId: string, atS: number) => string;
  patchStep: (id: string, patch: Partial<ScenarioStep>) => void;
  removeStep: (id: string) => void;
  setOpenStep: (id: string | null) => void;
  setResult: (r: SimulationResult | null) => void;
  setBusy: (on: boolean) => void;
  setError: (e: string | null) => void;
}

export const useSim = create<SimStore>((set, get) => ({
  caseId: null,
  draft: blankScenario(),
  result: null,
  stale: false,
  busy: false,
  error: null,
  openStep: null,
  stopAt: null,
  setStopAt: (stopAt) => set({ stopAt }),
  reset: (caseId, draft) => set({ caseId, draft: draft ?? blankScenario(), result: null, stale: false, busy: false, error: null, openStep: null, stopAt: null }),
  setDraft: (fn) => set((s) => ({ draft: fn(s.draft), stale: s.result !== null, error: null })),
  addStep: (kind, objectId, atS) => {
    const id = nextId("s", get().draft.steps.map((x) => x.id));
    get().setDraft((d) => ({ ...d, steps: [...d.steps, blankStep(id, kind, objectId, atS)] }));
    set({ openStep: id });
    return id;
  },
  patchStep: (id, patch) => get().setDraft((d) => ({ ...d, steps: d.steps.map((x) => (x.id === id ? { ...x, ...patch } : x)) })),
  removeStep: (id) => get().setDraft((d) => ({ ...d, steps: d.steps.filter((x) => x.id !== id) })),
  setOpenStep: (openStep) => set({ openStep }),
  setResult: (result) => set({ result, stale: false, error: null }),
  setBusy: (busy) => set({ busy }),
  setError: (error) => set({ error }),
}));
