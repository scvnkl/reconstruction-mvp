// Левая колонка рабочего экрана до доски (задание 08): суть дела и опись материалов.
import { mediaUrl } from "../api/client";
import { ru } from "../scene/units.ts";
import type { CaseView } from "../types/generated";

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

export function CaseBrief({ view }: { view: CaseView }) {
  const c = view.case;
  const facts: [string, number][] = [
    ["Материалы", c.sources.length],
    ["Пятна крови", c.stains.length],
    ["Пробы", c.samples.length],
    ["Показания", c.statements.length],
    ["Наблюдения", c.observations.length],
  ];
  return (
    <aside className="brief" aria-labelledby="brief-title">
      <p className="eyebrow label">
        <span className="rule" aria-hidden="true" /> Дело {c.id}
      </p>
      <h1 id="brief-title">
        {c.title}
        <span className="brand-dot">.</span>
      </h1>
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
      <p className="brief-note">Доска связей появится здесь в задании 08.</p>
      <p className="disclaimer">{c.disclaimer}</p>
    </aside>
  );
}
