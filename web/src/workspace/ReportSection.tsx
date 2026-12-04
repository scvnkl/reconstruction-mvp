// Раздел «Отчёт»: документ для чтения и выгрузки. Коды материалов и улик в тексте — ссылки: открывают запись
// в контекстной панели, документ остаётся на месте; закрытие панели возвращает фокус к той же ссылке.
import { useCallback } from "react";
import { inspect } from "../app/navigate";
import { ReportPanel } from "../panels/ReportPanel";
import { evidenceMarkers } from "../scene/caseGeometry.ts";
import type { CaseView } from "../types/generated";
import { nameOf } from "../ui/labels";
import { openSource } from "../ui/SourceChip";

export function ReportSection({ view }: { view: CaseView }) {
  const c = view.case;
  const refs = useCallback(
    (code: string, key: number) => {
      if (c.sources.some((s) => s.id === code))
        return (
          <button key={key} type="button" className="ref-link" onClick={(e) => openSource(code, e)} title={`${nameOf(c, code)}: открыть материал`} data-ref={code}>
            {code}
          </button>
        );
      const m = evidenceMarkers(c).find((x) => x.id === code);
      if (m)
        return (
          <button key={key} type="button" className="ref-link ref-link--tag" onClick={() => inspect(code)} title={`${m.number}. ${m.label}: открыть улику`} data-ref={code}>
            <span className="tag" aria-hidden="true">
              {m.number}
            </span>
            {code}
          </button>
        );
      return null;
    },
    [c],
  );
  return (
    <div className="report-page">
      <ReportPanel caseId={c.id} state={view.state} refs={refs} />
    </div>
  );
}
