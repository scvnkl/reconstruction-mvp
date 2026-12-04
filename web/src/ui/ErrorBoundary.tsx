// Предохранитель панели: если сцена, доска или панель упали, остальной экран работает дальше. Ошибка с кодом уходит
// в журнал сервера; на месте панели — оборванная нить и код, по которому её найти: python tools/logs.py --id <код>.
import { Component, type ReactNode } from "react";
import { reportError } from "../app/errors";

interface State {
  error: Error | null;
  code: string | null;
  /** отчёт в журнал уже вернулся (с кодом или без) */
  reported: boolean;
}

export const BROKEN_THREAD = String.raw`
  ●───────────╮        ╭──────────●
              ╰──╮  ╭──╯
                 ╳  ╳
              ╭──╯  ╰──╮
  ●───────────╯   ⁞    ╰──────────●`;

export class ErrorBoundary extends Component<{ where: string; children: ReactNode }, State> {
  state: State = { error: null, code: null, reported: false };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error, code: null, reported: false };
  }

  componentDidCatch(error: Error, info: { componentStack?: string | null }) {
    const e = new Error(error.message);
    e.stack = `${error.stack ?? ""}\n--- компоненты ---${info.componentStack ?? ""}`;
    void reportError(e, this.props.where).then((code) => this.setState({ code, reported: true }));
  }

  render() {
    const { error, code, reported } = this.state;
    if (!error) return this.props.children;
    return (
      <div className="panel-crash" role="alert" data-testid={`crash-${this.props.where}`}>
        <pre className="panel-crash-art" aria-hidden="true">{BROKEN_THREAD}</pre>
        <p>
          <b>Эта часть экрана упала</b> — остальное работает.
        </p>
        <p className="muted">
          {error.message}
          {code
            ? ` · код ошибки ${code}, он записан в журнал var/logs/nit.log`
            : reported
              ? " · в журнал не записано (сервер не ответил или ошибок слишком много) — подробности в консоли браузера, F12"
              : " · записываю в журнал…"}
        </p>
        <button type="button" className="btn" onClick={() => this.setState({ error: null, code: null, reported: false })}>
          Поднять панель заново
        </button>
      </div>
    );
  }
}
