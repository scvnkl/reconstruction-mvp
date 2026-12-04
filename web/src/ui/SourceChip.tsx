// Чип материала: клик открывает материал в контекстной панели. Подпись — короткое имя, полное — в подсказке.
// Чип внутри самой панели открывает материал «вглубь»: в панели появится «← назад» к тому, что было открыто.
import type { MouseEvent } from "react";
import { useInspector } from "../state/inspector";
import type { Case } from "../types/generated";
import { nameOf, SOURCE_TYPE } from "./labels";

/** Открыть материал (или записи с материалами) в контекстной панели. */
export function openSource(id: string, e?: MouseEvent<HTMLElement>) {
  const ins = useInspector.getState();
  const inside = e?.currentTarget.closest("[data-inspector]");
  ins.open({ kind: "source", id }, { from: inside ? ins.item : null });
}

export function SourceChip({ c, id }: { c: Case; id: string }) {
  const src = c.sources.find((s) => s.id === id);
  const label = nameOf(c, id);
  return (
    <button
      type="button"
      className="chip"
      onClick={(e) => openSource(id, e)}
      title={`${label}: открыть материал`}
      data-chip={id}
    >
      {src && <span className="chip-kind">{SOURCE_TYPE[src.type] ?? src.type}</span>}
      <span className="chip-name">{short(label)}</span>
    </button>
  );
}

export function SourceChips({ c, ids, empty = "—" }: { c: Case; ids: string[]; empty?: string }) {
  const uniq = [...new Set(ids)];
  if (!uniq.length) return <span className="muted">{empty}</span>;
  return (
    <span className="chips">
      {uniq.map((id) => (
        <SourceChip key={id} c={c} id={id} />
      ))}
    </span>
  );
}

const short = (s: string) => (s.length > 34 ? s.slice(0, 32).trimEnd() + "…" : s);
