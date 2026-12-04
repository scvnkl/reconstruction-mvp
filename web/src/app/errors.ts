// Ошибки интерфейса — в журнал сервера (var/logs/nit.log), рядом с ошибками сервера: разбирать баги по одному журналу.
// Ловим необработанные исключения и отказы промисов во всём окне; упавшую панель ловит ErrorBoundary.
// Повторы одной ошибки не шлём, а возвращаем код первого отчёта; шум браузера (ResizeObserver) не шлём вовсе
// (ui/reportGate.ts). Всего — не больше 30 отчётов за сеанс.
import { api } from "../api/client";
import { createGate, isNoise } from "../ui/reportGate.ts";

const gate = createGate(30);

const caseId = () => new URLSearchParams(location.search).get("case") ?? null;

/** Отправить ошибку; вернуть код записи в журнале (или null: шум, предел отчётов, сервер недоступен). */
export function reportError(error: unknown, where: string): Promise<string | null> {
  const e = error instanceof Error ? error : new Error(String(error));
  if (!isNoise(e.message)) console.error(`[нить] ${where}:`, e);
  return gate.report(e.message, async () => {
    const ack = await api.reportError({ message: e.message.slice(0, 2000), stack: e.stack?.slice(0, 8000) ?? null, where, caseId: caseId(), url: location.pathname + location.search });
    return ack?.errorId ?? null;
  });
}

export function installErrorReporting(): void {
  addEventListener("error", (ev) => void reportError(ev.error ?? ev.message, "window"));
  addEventListener("unhandledrejection", (ev) => void reportError(ev.reason, "promise"));
}
