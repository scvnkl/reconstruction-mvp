// Чип материала: клик открывает карточку оригинала. Подпись — короткое имя, полное — в подсказке.
import type { Case } from "../types/generated";
import { nameOf, SOURCE_TYPE } from "./labels";
import { useSheet } from "./sheet";

export function SourceChip({ c, id }: { c: Case; id: string }) {
  const open = useSheet((s) => s.open);
  const src = c.sources.find((s) => s.id === id);
  const label = nameOf(c, id);
  return (
    <button
      type="button"
      className="chip"
      onClick={() => open(id)}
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
