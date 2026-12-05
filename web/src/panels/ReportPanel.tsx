// Отчёт: собирает сервер (GET /report). Здесь — документ для чтения, «Скачать .md» и «Печать» (PDF из браузера).
// Ссылки на материалы в тексте открывают материал в контекстной панели; чтение продолжается с того же места.
import { useCallback, useEffect, useState } from "react";
import { api } from "../api/client";
import { REGION_INFO } from "../app/regions.ts";
import { usePrefs } from "../state/prefs.ts";
import type { CaseState } from "../types/generated";
import { Markdown, type RefRenderer } from "../ui/Markdown";

export function ReportPanel({ caseId, state, refs = null }: { caseId: string; state: CaseState; refs?: RefRenderer | null }) {
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const region = usePrefs((s) => s.region);

  const load = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      setText(await api.report(caseId, region));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, [caseId, region]);

  // Решения эксперта меняют отчёт: пересобираем при каждом изменении состояния дела.
  useEffect(() => {
    load();
  }, [load, state]);

  function download() {
    if (!text) return;
    const url = URL.createObjectURL(new Blob([text], { type: "text/markdown;charset=utf-8" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: `${caseId}-report-${region}.md` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <div className="report">
      <div className="panel-bar">
        <button type="button" className="btn btn--accent" onClick={download} disabled={!text} data-testid="report-download">
          Скачать .md
        </button>
        <button type="button" className="btn btn--line" onClick={() => print()} disabled={!text} data-testid="report-print">
          Печать
        </button>
        <button type="button" className="btn btn--quiet" onClick={load} disabled={busy}>
          {busy ? "Собираю…" : "Обновить"}
        </button>
        <span
          className="muted report-form"
          title="Стандарт региона меняется в шапке. Для PDF выберите в окне печати «Сохранить как PDF»."
          data-testid="report-form"
        >
          Форма: {REGION_INFO[region].form}
        </span>
        {error && (
          <span className="panel-error" role="alert">
            Отчёт не собран: {error}
          </span>
        )}
      </div>
      <article className="report-doc" data-testid="report-doc">
        {text ? <Markdown text={text} refs={refs} /> : <p className="muted">Собираю отчёт…</p>}
      </article>
    </div>
  );
}
