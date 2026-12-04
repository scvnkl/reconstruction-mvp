// Раздел «Версии»: матрица получает всю рабочую область — полные названия версий и читаемый текст проверок.
// Выбор ячейки открывает её основание в контекстной панели («Что предполагает версия», «Что зафиксировано»,
// «На чём основано»); оттуда — «Посмотреть на плане» и «Открыть в сцене» с возвратом к той же ячейке.
// «Что проверить» — второй вид того же раздела. Предложение версий ИИ и ручная работа — в самой матрице.
import { useEffect, useState } from "react";
import { MatrixPanel, NextChecksPanel } from "../panels/MatrixPanel";
import type { VersionsView } from "../state/route.ts";
import { useWorkspace } from "../state/workspace";
import type { CaseState, CaseView } from "../types/generated";

type OnState = (fn: (s: CaseState) => CaseState) => void;

export function VersionsSection({ view, onState }: { view: CaseView; onState: OnState }) {
  const v = useWorkspace((s) => s.versionsView);
  const [seen, setSeen] = useState<VersionsView[]>([v]);
  useEffect(() => {
    if (!seen.includes(v)) setSeen((all) => [...all, v]);
  }, [v, seen]);
  return (
    <>
      {seen.map((x) => (
        <div key={x} className={`ver ver--${x}`} hidden={x !== v} data-testid={`versions-${x}`}>
          {x === "matrix" && <MatrixPanel c={view.case} state={view.state} onState={onState} />}
          {x === "next" && <NextChecksPanel c={view.case} state={view.state} />}
        </div>
      ))}
    </>
  );
}
