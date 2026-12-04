// Какие ошибки интерфейса слать в журнал и как не слать одну и ту же много раз (чистый модуль, без запросов).
// Повтор той же ошибки (из окна и из упавшей панели, или каждый кадр) получает код ПЕРВОГО отчёта —
// раньше повтор получал «нет кода», и панель ошибочно писала, что сервер не ответил.

/** Безвредные сообщения браузера: не ошибки приложения, в журнал не идут. */
const NOISE = [/^ResizeObserver loop/i, /^Script error\.?$/];

export const isNoise = (message: string) => NOISE.some((re) => re.test(message.trim()));

export type Send = () => Promise<string | null>;

export interface Gate {
  /** Код записи в журнале: новый отчёт, код прежнего такого же отчёта, или null — не отправлено (шум, предел, сервер молчит). */
  report(message: string, send: Send): Promise<string | null>;
  readonly sent: number;
}

export function createGate(limit = 30): Gate {
  const seen = new Map<string, Promise<string | null>>();
  let sent = 0;
  return {
    report(message, send) {
      if (isNoise(message)) return Promise.resolve(null);
      const known = seen.get(message);
      if (known) return known;
      if (sent >= limit) return Promise.resolve(null);
      sent++;
      const p = send().catch(() => null);
      seen.set(message, p);
      return p;
    },
    get sent() {
      return sent;
    },
  };
}
