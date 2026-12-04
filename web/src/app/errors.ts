// Ошибки интерфейса — в журнал сервера (var/logs/nit.log), рядом с ошибками сервера: разбирать баги по одному журналу.
// Ловим необработанные исключения и отказы промисов во всём окне; упавшую панель ловит ErrorBoundary.
// Одинаковые ошибки подряд не шлём (сцена может падать каждый кадр), всего — не больше MAX_REPORTS за сеанс.
import { api } from "../api/client";

const MAX_REPORTS = 30;
let sent = 0;
let last = "";

const caseId = () => new URLSearchParams(location.search).get("case") ?? undefined;

/** Отправить ошибку; вернуть код записи в журнале (или null, если сервер недоступен или ошибка — повтор). */
export async function reportError(error: unknown, where: string): Promise<string | null> {
  const e = error instanceof Error ? error : new Error(String(error));
  const sig = `${where}|${e.message}`;
  if (sig === last || sent >= MAX_REPORTS) return null;
  last = sig;
  sent++;
  console.error(`[нить] ${where}:`, e);
  const ack = await api.reportError({ message: e.message.slice(0, 2000), stack: e.stack?.slice(0, 8000) ?? null, where, caseId: caseId() ?? null, url: location.pathname + location.search });
  return ack?.errorId ?? null;
}

export function installErrorReporting(): void {
  addEventListener("error", (ev) => void reportError(ev.error ?? ev.message, "window"));
  addEventListener("unhandledrejection", (ev) => void reportError(ev.reason, "promise"));
}
