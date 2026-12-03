// Переходы между экранами: «затемнение и наезд» через View Transitions API, если браузер его умеет
// и пользователь не просил сократить движение. Иначе экран меняется сразу.
import { flushSync } from "react-dom";

export const reducedMotion = () => typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;

type WithTransition = Document & { startViewTransition?: (cb: () => void) => { finished: Promise<void> } };

export function sceneTransition(update: () => void): Promise<void> {
  const d = document as WithTransition;
  if (!d.startViewTransition || reducedMotion()) {
    update();
    return Promise.resolve();
  }
  return d.startViewTransition(() => flushSync(update)).finished.catch(() => undefined);
}
