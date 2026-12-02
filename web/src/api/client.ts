// Единый API-клиент. Все запросы интерфейса идут только через него.
// Типы — из src/types/generated.ts (npm run gen:types), руками их не дублируем.
import type { CaseSummary, CaseView, Health } from "../types/generated";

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
  return (await res.json()) as T;
}

export const api = {
  health: () => request<Health>("/health"),
  listCases: () => request<CaseSummary[]>("/cases"),
  getCase: (id: string) => request<CaseView>(`/cases/${encodeURIComponent(id)}`),
  // Остальные методы добавляют задания 06 и 09 по таблице API в PROJECT.md
  request,
};

/** Адрес оригинала материала дела (эндпоинт media делает задание 06). */
export const mediaUrl = (caseId: string, path: string) =>
  `${BASE}/cases/${encodeURIComponent(caseId)}/media/${path.split("/").map(encodeURIComponent).join("/")}`;
