// Карточка оригинала: что за материал, насколько он надёжен, оговорка, сам текст показания или файл.
// Открывается чипом из любой панели; Esc или «Закрыть» — обратно.
import { useEffect, useRef, useState } from "react";
import { mediaUrl } from "../api/client";
import { sourcesFor } from "../scene/sources";
import { useScene } from "../state/scene";
import type { Case, Source } from "../types/generated";
import { nameOf, num, SOURCE_TYPE } from "./labels";
import { useSheet } from "./sheet";

export function SourceSheet({ c }: { c: Case }) {
  const id = useSheet((s) => s.id);
  const open = useSheet((s) => s.open);
  const select = useScene((s) => s.select);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!id) return;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && open(null);
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [id, open]);

  if (!id) return null;
  const sources = sourcesFor(c, id);
  const subject = c.sources.some((s) => s.id === id) ? null : nameOf(c, id);
  return (
    <div className="sheet" role="dialog" aria-modal="false" aria-labelledby="sheet-title" data-testid="source-sheet">
      <header className="sheet-head">
        <p className="label">Материал дела{subject ? ` · ${subject}` : ""}</p>
        <button ref={closeRef} type="button" className="btn btn--quiet" onClick={() => open(null)} aria-label="Закрыть">
          Закрыть
        </button>
      </header>
      {sources.length === 0 && <p className="muted">У этой записи нет материала в деле.</p>}
      {sources.map((s, i) => (
        <SourceBody key={s.id} c={c} s={s} first={i === 0} />
      ))}
      {subject && (
        <button type="button" className="btn" onClick={() => select(id)}>
          Показать на доске и сцене
        </button>
      )}
    </div>
  );
}

function SourceBody({ c, s, first }: { c: Case; s: Source; first: boolean }) {
  const statement = c.statements.find((x) => x.sourceId === s.id);
  // Пустой или повреждённый файл фото: вместо значка сломанной картинки — понятная строка.
  const [broken, setBroken] = useState<string | null>(null);
  return (
    <article className="sheet-source" data-source={s.id}>
      <h3 id={first ? "sheet-title" : undefined}>{s.label}</h3>
      <dl className="sheet-facts">
        <div>
          <dt>Вид</dt>
          <dd>{SOURCE_TYPE[s.type] ?? s.type}</dd>
        </div>
        <div>
          <dt>Надёжность</dt>
          <dd className="num">{num(s.reliabilityWeight, 1)}</dd>
        </div>
        {s.capturedAt && (
          <div>
            <dt>Получен</dt>
            <dd>{s.capturedAt}</dd>
          </div>
        )}
        <div>
          <dt>ID</dt>
          <dd className="mono">{s.id}</dd>
        </div>
      </dl>
      {s.caveat && <p className="sheet-caveat">Оговорка: {s.caveat}</p>}
      {statement && (
        <blockquote className="sheet-quote">
          <p>{statement.text}</p>
          <footer>— {nameOf(c, statement.speakerId)}</footer>
        </blockquote>
      )}
      {s.asset ? (
        <p>
          {s.type === "photo" && broken !== s.asset && (
            <img className="sheet-img" src={mediaUrl(c.id, s.asset)} alt={s.label} onError={() => setBroken(s.asset ?? null)} />
          )}
          {broken === s.asset && (
            <span className="muted" data-testid="asset-broken">
              Файл оригинала не открывается: он пуст или повреждён. Запись материала выше остаётся в силе.{" "}
            </span>
          )}
          <a href={mediaUrl(c.id, s.asset)} target="_blank" rel="noreferrer" data-source-link={s.id}>
            Открыть оригинал
          </a>
        </p>
      ) : (
        !statement && <p className="muted">Файла оригинала в учебном деле нет: материал описан записью выше.</p>
      )}
    </article>
  );
}
