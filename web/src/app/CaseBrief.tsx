// Левая колонка рабочего экрана: шапка дела и две вкладки — пробковая доска (задание 08) и опись материалов.
import { useState } from "react";
import { mediaUrl } from "../api/client";
import { Board } from "../board/Board";
import { ru } from "../scene/units.ts";
import type { CaseState, CaseView } from "../types/generated";

const TYPE: Record<string, string> = {
  photo: "фото",
  video: "видео",
  log: "журнал",
  document: "документ",
  measurement: "замер",
  reference: "справка",
  lab: "лаборатория",
  statement: "показания",
  scan: "скан",
  other: "материал",
};

type Tab = "board" | "inventory";

export function CaseBrief({ view, onState }: { view: CaseView; onState: (fn: (s: CaseState) => CaseState) => void }) {
  const c = view.case;
  const [tab, setTab] = useState<Tab>("board");
  const tabs: [Tab, string][] = [
    ["board", "Доска"],
    ["inventory", "Опись"],
  ];
  return (
    <aside className="brief" aria-labelledby="brief-title">
      <header className="brief-head">
        <div>
          <p className="eyebrow label">
            <span className="rule" aria-hidden="true" /> Дело {c.id}
          </p>
          <h1 id="brief-title">
            {c.title}
            <span className="brand-dot">.</span>
          </h1>
        </div>
        <div className="brief-tabs" role="tablist" aria-label="Левая панель">
          {tabs.map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              id={`tab-${id}`}
              aria-selected={tab === id}
              aria-controls={`panel-${id}`}
              tabIndex={tab === id ? 0 : -1}
              onClick={() => setTab(id)}
              onKeyDown={(e) => {
                if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
                  const next = tab === "board" ? "inventory" : "board";
                  setTab(next);
                  document.getElementById(`tab-${next}`)?.focus();
                }
              }}
              data-testid={`tab-${id}`}
            >
              {label}
            </button>
          ))}
        </div>
      </header>
      {tab === "board" ? (
        <div className="brief-board" role="tabpanel" id="panel-board" aria-labelledby="tab-board">
          <Board view={view} onState={onState} />
        </div>
      ) : (
        <div className="brief-inventory" role="tabpanel" id="panel-inventory" aria-labelledby="tab-inventory">
          <Inventory view={view} />
        </div>
      )}
    </aside>
  );
}

function Inventory({ view }: { view: CaseView }) {
  const c = view.case;
  const facts: [string, number][] = [
    ["Материалы", c.sources.length],
    ["Пятна крови", c.stains.length],
    ["Пробы", c.samples.length],
    ["Показания", c.statements.length],
    ["Наблюдения", c.observations.length],
  ];
  return (
    <>
      <p className="brief-summary">{c.summary}</p>
      <dl className="brief-facts">
        {facts.map(([k, v]) => (
          <div key={k}>
            <dt className="label">{k}</dt>
            <dd className="num" data-testid={k === "Материалы" ? "sources-count" : undefined}>
              {v}
            </dd>
          </div>
        ))}
      </dl>
      <h2 className="section-label label">
        <span>Опись материалов</span>
        <span className="counter">{c.sources.length}</span>
      </h2>
      <table className="sources">
        <thead>
          <tr>
            <th scope="col">Материал</th>
            <th scope="col">Тип</th>
            <th scope="col" className="num">
              Надёжность
            </th>
          </tr>
        </thead>
        <tbody>
          {c.sources.map((s) => (
            <tr key={s.id}>
              <td>
                {s.asset ? (
                  <a href={mediaUrl(c.id, s.asset)} target="_blank" rel="noreferrer">
                    {s.label}
                  </a>
                ) : (
                  s.label
                )}
                {s.caveat && <span className="sources-caveat">{s.caveat}</span>}
              </td>
              <td>{TYPE[s.type] ?? s.type}</td>
              <td className="num">{ru(s.reliabilityWeight, 1)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="disclaimer">{c.disclaimer}</p>
    </>
  );
}
