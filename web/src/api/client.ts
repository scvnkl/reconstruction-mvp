// Единый API-клиент. Все запросы интерфейса идут только через него.
// Типы — из src/types/generated.ts (npm run gen:types), руками их не дублируем.
import type {
  AgentEvent,
  ClientErrorAck,
  ClientErrorReport,
  AchMatrix,
  PhysicsReport,
  BpaRequest,
  CardPosition,
  CaseObject,
  CaseSummary,
  CaseView,
  ScanImportResponse,
  ChemRequest,
  Check,
  ClaimCheckResponse,
  Clarification,
  DetectiveResponse,
  ExpertResponse,
  FurnitureMove,
  FurniturePatch,
  Health,
  Hypothesis,
  HypothesesUpdate,
  MarkIn,
  MarkPatch,
  ParseResponse,
  RankedCheck,
  RunsResponse,
  Scenario,
  SceneBrief,
  SimulationResult,
  Source,
  SourcePatch,
  Thread,
  ThreadCreate,
  ThreadUpdate,
  VersionReview,
} from "../types/generated";
import { parseSse } from "./sse.ts";
import type { Region } from "../state/prefs.ts";

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

const BASE = "/api";

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(BASE + path, {
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
  });
  if (!res.ok) {
    let detail = res.statusText;
    try {
      const body = await res.json();
      detail = typeof body.detail === "string" ? body.detail : JSON.stringify(body.detail ?? body);
    } catch {
      /* тело не JSON */
    }
    throw new ApiError(res.status, detail);
  }
  if (res.status === 204) return null as T;
  return (await res.json()) as T;
}

/** Запрос отменён (повторный запуск, другое дело, ушли из раздела): это не ошибка, показывать нечего. */
export const isAbort = (e: unknown) => e instanceof DOMException && e.name === "AbortError";

/**
 * Потоковый вызов агента: события (этапы, текст модели, решение стража) уходят в onEvent по мере прихода,
 * итог — как у обычного метода. Сервер без потокового метода (старый) — обычный запрос, текст придёт разом.
 * signal отменяет запрос: после отмены onEvent не вызывается ни разу — поздний кусочек старого ответа
 * не попадает в ленту нового запуска.
 */
async function stream<T>(path: string, body: unknown, onEvent: (e: AgentEvent) => void, fallback: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  const res = await fetch(BASE + path + "/stream", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal,
  });
  if (res.status === 404 || res.status === 405 || !res.body) return fallback();
  if (!res.ok) throw new ApiError(res.status, res.statusText);
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  const stop = () => void reader.cancel().catch(() => undefined);
  signal?.addEventListener("abort", stop, { once: true });
  let buffer = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      signal?.throwIfAborted();
      if (done) break;
      const parsed = parseSse(buffer + value);
      buffer = parsed.rest;
      for (const ev of parsed.events) {
        if (ev.type === "result") return ev.data as T;
        if (ev.type === "error") throw new ApiError(ev.status ?? 500, ev.detail ?? "ошибка сервера");
        onEvent(ev);
      }
    }
  } finally {
    signal?.removeEventListener("abort", stop);
  }
  throw new ApiError(502, "поток оборвался до итога");
}

const reportPath = (id: string, standard: Region = "ru") =>
  `/cases/${encodeURIComponent(id)}/report?standard=${encodeURIComponent(standard)}`;
/** Адрес отчёта для ссылки «Открыть .md». */
export const reportUrl = (id: string, standard: Region = "ru") => BASE + reportPath(id, standard);

const c = (id: string) => `/cases/${encodeURIComponent(id)}`;
const post = <T>(path: string, body?: unknown, signal?: AbortSignal) =>
  request<T>(path, { method: "POST", body: body === undefined ? undefined : JSON.stringify(body), signal });
const put = <T>(path: string, body: unknown) => request<T>(path, { method: "PUT", body: JSON.stringify(body) });

export const api = {
  health: () => request<Health>("/health"),
  listCases: () => request<CaseSummary[]>("/cases"),
  getCase: (id: string) => request<CaseView>(`/cases/${encodeURIComponent(id)}`),
  /** Своё дело из скана помещения: файл .nitscan уходит телом запроса, комнату строит сервер. */
  importScan: (title: string, file: Blob, signal?: AbortSignal) =>
    request<ScanImportResponse>(`/cases/import-scan?title=${encodeURIComponent(title)}`, {
      method: "POST",
      body: file,
      headers: { "Content-Type": "application/octet-stream" },
      signal,
    }),
  /** Удалить своё дело (показательное сервер не удалит: 403). */
  deleteCase: (id: string) => request<null>(c(id), { method: "DELETE" }),

  // Материалы и метки своего дела (задание 22). Показательное дело сервер не меняет: 403.
  /** Файл уходит телом запроса; тип, SHA-256 и дату съёмки определяет сервер. */
  uploadSource: (id: string, file: File, signal?: AbortSignal) =>
    request<Source>(`${c(id)}/sources?name=${encodeURIComponent(file.name)}`, {
      method: "POST",
      body: file,
      headers: { "Content-Type": "application/octet-stream" },
      signal,
    }),
  patchSource: (id: string, sourceId: string, body: Partial<SourcePatch>) =>
    request<Source>(`${c(id)}/sources/${encodeURIComponent(sourceId)}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteSource: (id: string, sourceId: string) => request<null>(`${c(id)}/sources/${encodeURIComponent(sourceId)}`, { method: "DELETE" }),
  createMark: (id: string, body: MarkIn) => post<CaseObject>(`${c(id)}/marks`, body),
  patchMark: (id: string, objectId: string, body: Partial<MarkPatch>) =>
    request<CaseObject>(`${c(id)}/marks/${encodeURIComponent(objectId)}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteMark: (id: string, objectId: string) => request<null>(`${c(id)}/marks/${encodeURIComponent(objectId)}`, { method: "DELETE" }),

  // Обстановка и события с предметами (задание 23). Переставить мебель можно только в своём деле (403 в показательном),
  // невозможное положение сервер отклоняет с причиной (422). Сценарий считается и сохраняется в любом деле.
  moveFurniture: (id: string, furnitureId: string, body: Partial<FurniturePatch>) =>
    request<FurnitureMove>(`${c(id)}/furniture/${encodeURIComponent(furnitureId)}`, { method: "PATCH", body: JSON.stringify(body) }),
  simulate: (id: string, scenario: Scenario, signal?: AbortSignal) => post<SimulationResult>(`${c(id)}/simulate`, scenario, signal),
  saveScenario: (id: string, scenario: Scenario) => put<Scenario>(`${c(id)}/scenarios/${encodeURIComponent(scenario.id)}`, scenario),
  deleteScenario: (id: string, scenarioId: string) => request<null>(`${c(id)}/scenarios/${encodeURIComponent(scenarioId)}`, { method: "DELETE" }),
  /** Описание места для модели ИИ: предметы, опоры, массы, правила. Числа в сценарий модель не пишет. */
  sceneBrief: (id: string) => request<SceneBrief>(`${c(id)}/scene-brief`),

  // Эксперты и агенты: недоступная модель — не ошибка, а llmStatus off/unavailable («ручной режим»)
  runBpa: (id: string, body: BpaRequest, signal?: AbortSignal) => post<ExpertResponse>(`${c(id)}/experts/bpa`, body, signal),
  runChem: (id: string, body: ChemRequest, signal?: AbortSignal) => post<ExpertResponse>(`${c(id)}/experts/chem`, body, signal),
  /** То же потоком: толкование эксперта видно по мере генерации, числа алгоритма — в итоге. */
  runBpaLive: (id: string, body: BpaRequest, onEvent: (e: AgentEvent) => void, signal?: AbortSignal) =>
    stream<ExpertResponse>(`${c(id)}/experts/bpa`, body, onEvent, () => api.runBpa(id, body, signal), signal),
  runChemLive: (id: string, body: ChemRequest, onEvent: (e: AgentEvent) => void, signal?: AbortSignal) =>
    stream<ExpertResponse>(`${c(id)}/experts/chem`, body, onEvent, () => api.runChem(id, body, signal), signal),
  parseStatement: (id: string, statementId: string) =>
    post<ParseResponse>(`${c(id)}/statements/${encodeURIComponent(statementId)}/parse`),
  proposeHypotheses: (id: string, signal?: AbortSignal) => post<DetectiveResponse>(`${c(id)}/detective/propose`, undefined, signal),
  /** То же потоком: текст модели виден по мере генерации. */
  proposeHypothesesLive: (id: string, onEvent: (e: AgentEvent) => void, signal?: AbortSignal) =>
    stream<DetectiveResponse>(`${c(id)}/detective/propose`, undefined, onEvent, () => api.proposeHypotheses(id, signal), signal),
  // Сверка версии с уликами: вывод алгоритма есть всегда, мнение ИИ — отдельно и только если модель доступна
  reviewVersion: (id: string, hypothesisId: string, signal?: AbortSignal) => post<VersionReview>(`${c(id)}/detective/review`, { hypothesisId }, signal),
  reviewVersionLive: (id: string, hypothesisId: string, onEvent: (e: AgentEvent) => void, signal?: AbortSignal) =>
    stream<VersionReview>(`${c(id)}/detective/review`, { hypothesisId }, onEvent, () => api.reviewVersion(id, hypothesisId, signal), signal),
  /** Ошибка интерфейса — в журнал сервера (var/logs/nit.log). Сама отправка ошибок не порождает. */
  reportError: (r: ClientErrorReport) =>
    fetch(BASE + "/logs/client", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(r), keepalive: true })
      .then((res) => (res.ok ? (res.json() as Promise<ClientErrorAck>) : null))
      .catch(() => null),

  // Проверка утверждений: Claim с секундами или ClaimDraft со временем «ЧЧ:ММ» (переводит сервер)
  checkClaims: (id: string, claims: unknown[]) => post<ClaimCheckResponse>(`${c(id)}/claims/check`, { claims }),
  saveHypotheses: (id: string, hypotheses: Hypothesis[], checks: Check[]) =>
    put<HypothesesUpdate>(`${c(id)}/hypotheses`, { hypotheses, checks }),
  ach: (id: string) => request<AchMatrix>(`${c(id)}/ach`),
  physics: (id: string) => request<PhysicsReport>(`${c(id)}/physics`),
  reviews: (id: string) => request<VersionReview[]>(`${c(id)}/reviews`),
  nextChecks: (id: string) => request<RankedCheck[]>(`${c(id)}/next-checks`),

  // Нити: state.threads перекрывает case.board.threads по id
  createThread: (id: string, body: ThreadCreate) => post<Thread>(`${c(id)}/threads`, body),
  updateThread: (id: string, threadId: string, body: ThreadUpdate) =>
    request<Thread>(`${c(id)}/threads/${encodeURIComponent(threadId)}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteThread: (id: string, threadId: string) =>
    request<null>(`${c(id)}/threads/${encodeURIComponent(threadId)}`, { method: "DELETE" }),

  saveCardPositions: (id: string, positions: Record<string, CardPosition>) =>
    put<Record<string, CardPosition>>(`${c(id)}/card-positions`, positions),
  saveClarifications: (id: string, items: Clarification[]) => put<Clarification[]>(`${c(id)}/clarifications`, items),
  runs: (id: string) => request<RunsResponse>(`${c(id)}/runs`),
  /** Учебный пример для показа без модели (fixtures/ дела, без ожидаемых ответов). */
  exampleHypotheses: (id: string) => request<HypothesesUpdate>(`${c(id)}/examples/hypotheses`),
  exampleClarifications: (id: string) => request<Clarification[]>(`${c(id)}/examples/clarifications`),
  /** Отчёт Markdown: собирает сервер из результатов алгоритмов, состояния и журнала. */
  report: async (id: string, standard: Region = "ru"): Promise<string> => {
    const res = await fetch(BASE + reportPath(id, standard));
    if (!res.ok) throw new ApiError(res.status, res.statusText);
    return res.text();
  },
  request,
};

/** Адрес оригинала материала дела (эндпоинт media делает задание 06). */
export const mediaUrl = (caseId: string, path: string) =>
  `${BASE}/cases/${encodeURIComponent(caseId)}/media/${path.split("/").map(encodeURIComponent).join("/")}`;
