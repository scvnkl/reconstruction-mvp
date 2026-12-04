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
  CaseSummary,
  CaseView,
  ChemRequest,
  Check,
  ClaimCheckResponse,
  Clarification,
  DetectiveResponse,
  ExpertResponse,
  Health,
  Hypothesis,
  HypothesesUpdate,
  ParseResponse,
  RankedCheck,
  RunsResponse,
  Thread,
  ThreadCreate,
  ThreadUpdate,
  VersionReview,
} from "../types/generated";
import { parseSse } from "./sse.ts";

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

/**
 * Потоковый вызов агента: события (этапы, текст модели, решение стража) уходят в onEvent по мере прихода,
 * итог — как у обычного метода. Сервер без потокового метода (старый) — обычный запрос, текст придёт разом.
 */
async function stream<T>(path: string, body: unknown, onEvent: (e: AgentEvent) => void, fallback: () => Promise<T>): Promise<T> {
  const res = await fetch(BASE + path + "/stream", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 404 || res.status === 405 || !res.body) return fallback();
  if (!res.ok) throw new ApiError(res.status, res.statusText);
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    const parsed = parseSse(buffer + value);
    buffer = parsed.rest;
    for (const ev of parsed.events) {
      if (ev.type === "result") return ev.data as T;
      if (ev.type === "error") throw new ApiError(ev.status ?? 500, ev.detail ?? "ошибка сервера");
      onEvent(ev);
    }
  }
  throw new ApiError(502, "поток оборвался до итога");
}

const reportPath = (id: string) => `/cases/${encodeURIComponent(id)}/report`;
/** Адрес отчёта для ссылки «Открыть .md». */
export const reportUrl = (id: string) => BASE + reportPath(id);

const c = (id: string) => `/cases/${encodeURIComponent(id)}`;
const post = <T>(path: string, body?: unknown) =>
  request<T>(path, { method: "POST", body: body === undefined ? undefined : JSON.stringify(body) });
const put = <T>(path: string, body: unknown) => request<T>(path, { method: "PUT", body: JSON.stringify(body) });

export const api = {
  health: () => request<Health>("/health"),
  listCases: () => request<CaseSummary[]>("/cases"),
  getCase: (id: string) => request<CaseView>(`/cases/${encodeURIComponent(id)}`),

  // Эксперты и агенты: недоступная модель — не ошибка, а llmStatus off/unavailable («ручной режим»)
  runBpa: (id: string, body: BpaRequest) => post<ExpertResponse>(`${c(id)}/experts/bpa`, body),
  runChem: (id: string, body: ChemRequest) => post<ExpertResponse>(`${c(id)}/experts/chem`, body),
  parseStatement: (id: string, statementId: string) =>
    post<ParseResponse>(`${c(id)}/statements/${encodeURIComponent(statementId)}/parse`),
  proposeHypotheses: (id: string) => post<DetectiveResponse>(`${c(id)}/detective/propose`),
  /** То же потоком: текст модели виден по мере генерации. */
  proposeHypothesesLive: (id: string, onEvent: (e: AgentEvent) => void) =>
    stream<DetectiveResponse>(`${c(id)}/detective/propose`, undefined, onEvent, () => api.proposeHypotheses(id)),
  // Сверка версии с уликами: вывод алгоритма есть всегда, мнение ИИ — отдельно и только если модель доступна
  reviewVersion: (id: string, hypothesisId: string) => post<VersionReview>(`${c(id)}/detective/review`, { hypothesisId }),
  reviewVersionLive: (id: string, hypothesisId: string, onEvent: (e: AgentEvent) => void) =>
    stream<VersionReview>(`${c(id)}/detective/review`, { hypothesisId }, onEvent, () => api.reviewVersion(id, hypothesisId)),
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
  report: async (id: string): Promise<string> => {
    const res = await fetch(BASE + reportPath(id));
    if (!res.ok) throw new ApiError(res.status, res.statusText);
    return res.text();
  },
  request,
};

/** Адрес оригинала материала дела (эндпоинт media делает задание 06). */
export const mediaUrl = (caseId: string, path: string) =>
  `${BASE}/cases/${encodeURIComponent(caseId)}/media/${path.split("/").map(encodeURIComponent).join("/")}`;
