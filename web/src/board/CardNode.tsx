// Карточка схемы связей: улика (с номером метки из сцены), человек, показание, расчёт, версия.
// Булавка — единственная «ручка» xyflow: нить тянут от булавки к булавке.
import { memo } from "react";
import { Handle, Position, type Node, type NodeProps } from "@xyflow/react";
import { markRanges, tilt, type BoardCard, type Glyph } from "./model.ts";

export interface ResultLine {
  label: string;
  value: string;
}

export type CardData = {
  card: BoardCard;
  /** Подсвечена: выбрана на доске или в сцене. */
  on: boolean;
  /** Второй конец нити ещё не выбран: карточка ждёт клика. */
  linking: boolean;
  /** Фрагменты показания, которые материалы опровергают. */
  marks?: string[];
  result?: { lines: ResultLine[]; note?: string } | null;
  computing?: boolean;
  onCompute?: () => void;
  score?: { score: number; rank: number; of: number; tie: boolean } | null;
  /** Номер метки улики в сцене (жёлтая табличка): связывает карточку со сценой. */
  marker?: number | null;
};

export type CardNodeType = Node<CardData, "card">;

function CardNodeImpl({ data }: NodeProps<CardNodeType>) {
  const { card, on, linking } = data;
  return (
    <article
      className={`bcard bcard--${card.type}${on ? " is-on" : ""}${linking ? " is-target" : ""}`}
      style={{ "--tilt": `${tilt(card.id)}deg` } as React.CSSProperties}
      data-card={card.id}
      data-status={card.status}
      aria-label={`${card.kicker}: ${card.title}. Статус: ${card.statusLabel}`}
    >
      <Handle type="source" position={Position.Top} className={`pin pin--${card.status}`} isConnectableStart isConnectableEnd />
      <span className="pin-status">{card.statusLabel}</span>
      <Body data={data} />
    </article>
  );
}

function Body({ data }: { data: CardData }) {
  const { card } = data;
  switch (card.type) {
    case "person":
      return (
        <div className="bcard-person">
          <Silhouette unknown={card.status === "unknown"} />
          <div>
            <h4 className="hand">{card.title}</h4>
            {card.text && <p>{card.text}</p>}
          </div>
        </div>
      );
    case "statement":
      return (
        <>
          <p className="bcard-kicker label">{card.kicker}</p>
          <h4 className="hand">{card.title}</h4>
          <p className="bcard-text">
            <Marked text={card.text ?? ""} quotes={data.marks ?? []} />
          </p>
        </>
      );
    case "evidence":
      return (
        <>
          <div className="polaroid-photo" aria-hidden="true">
            <Icon glyph={card.glyph ?? "other"} />
            <span className="polaroid-kind label">{card.kicker}</span>
            {data.marker != null && <span className="tag bcard-tag" title={`Метка ${data.marker} в сцене`}>{data.marker}</span>}
          </div>
          <h4 className="hand polaroid-caption">{card.title}</h4>
          {card.text && <p className="bcard-caveat">{card.text}</p>}
        </>
      );
    case "result":
      return (
        <>
          <p className="bcard-kicker label">{card.kicker}</p>
          <h4>{card.title}</h4>
          {data.result ? (
            <>
              <dl className="printout">
                {data.result.lines.map((l) => (
                  <div key={l.label}>
                    <dt>{l.label}</dt>
                    <dd className="num">{l.value}</dd>
                  </div>
                ))}
              </dl>
              {data.result.note && <p className="bcard-caveat">{data.result.note}</p>}
              <span className="stamp label" aria-hidden="true">вычислено</span>
            </>
          ) : (
            <button type="button" className="bcard-compute nodrag" onClick={data.onCompute} disabled={data.computing} aria-busy={data.computing}>
              {data.computing ? "Считаю…" : "Посчитать"}
            </button>
          )}
        </>
      );
    case "hypothesis":
      return (
        <>
          <p className="bcard-kicker label">{card.kicker}</p>
          <h4 className="hand">{card.title}</h4>
          {data.score ? (
            <p className="sticker-score">
              <span className="num">{data.score.rank}-я из {data.score.of}</span>
              <span>несоответствий: <b className="num">{String(data.score.score).replace(".", ",")}</b></span>
              {data.score.tie && <span>улики не различают первые версии</span>}
            </p>
          ) : (
            <p className="sticker-score">счёт появится после проверки</p>
          )}
        </>
      );
  }
}

function Marked({ text, quotes }: { text: string; quotes: string[] }) {
  const ranges = markRanges(text, quotes);
  if (ranges.length === 0) return <>{text}</>;
  const parts: React.ReactNode[] = [];
  let at = 0;
  ranges.forEach(([from, to], i) => {
    if (from > at) parts.push(text.slice(at, from));
    parts.push(
      <mark key={i} className="contra" title="Материалы дела опровергают этот фрагмент">
        {text.slice(from, to)}
      </mark>,
    );
    at = to;
  });
  if (at < text.length) parts.push(text.slice(at));
  return <>{parts}</>;
}

function Silhouette({ unknown }: { unknown: boolean }) {
  return (
    <svg className="silhouette" viewBox="0 0 48 56" aria-hidden="true">
      <circle cx="24" cy="18" r="10" />
      <path d="M5 56c0-12 8.5-20 19-20s19 8 19 20z" />
      {unknown && (
        <text x="24" y="23" textAnchor="middle">
          ?
        </text>
      )}
    </svg>
  );
}

const ICONS: Record<Glyph, React.ReactNode> = {
  photo: (
    <>
      <rect x="6" y="12" width="36" height="24" rx="2" />
      <circle cx="24" cy="24" r="7" />
      <path d="M15 12l3-4h12l3 4" />
    </>
  ),
  video: (
    <>
      <rect x="6" y="12" width="36" height="24" />
      <path d="M6 18h36M6 30h36M14 12v6M24 12v6M34 12v6M14 30v6M24 30v6M34 30v6" />
    </>
  ),
  log: <path d="M10 10h28M10 17h28M10 24h20M10 31h28M10 38h16" />,
  document: (
    <>
      <path d="M12 6h17l8 8v28H12z" />
      <path d="M29 6v8h8M17 22h15M17 28h15M17 34h10" />
    </>
  ),
  measurement: (
    <>
      <rect x="5" y="18" width="38" height="12" />
      <path d="M10 18v5M15 18v3M20 18v5M25 18v3M30 18v5M35 18v3M40 18v5" />
    </>
  ),
  reference: (
    <>
      <path d="M8 10h14a4 4 0 0 1 4 4v26a3 3 0 0 0-3-3H8zM40 10H28a4 4 0 0 0-4 4" />
      <path d="M40 10v27H27a3 3 0 0 0-3 3" />
    </>
  ),
  lab: (
    <>
      <path d="M19 6h10M21 6v13L10 38a3 3 0 0 0 3 4h22a3 3 0 0 0 3-4L27 19V6" />
      <path d="M15 30h18" />
    </>
  ),
  item: (
    <>
      <path d="M8 16l16-8 16 8v18l-16 8-16-8z" />
      <path d="M8 16l16 8 16-8M24 24v18" />
    </>
  ),
  pattern: (
    <>
      <circle cx="16" cy="18" r="4" />
      <circle cx="29" cy="14" r="2.5" />
      <ellipse cx="27" cy="29" rx="5" ry="3" transform="rotate(-25 27 29)" />
      <circle cx="13" cy="33" r="2" />
      <circle cx="37" cy="36" r="1.6" />
    </>
  ),
  sample: (
    <>
      <path d="M18 6h12M20 6v30a4 4 0 0 0 8 0V6" />
      <path d="M20 26h8" />
    </>
  ),
  scan: (
    <>
      <path d="M8 16l16-8 16 8v18l-16 8-16-8z" />
      <path d="M4 8v-4h6M44 8V4h-6M4 40v4h6M44 40v4h-6" />
    </>
  ),
  other: (
    <>
      <path d="M12 6h24v36H12z" />
      <path d="M17 14h14M17 20h14M17 26h10" />
    </>
  ),
};

function Icon({ glyph }: { glyph: Glyph }) {
  return (
    <svg className="polaroid-icon" viewBox="0 0 48 48" aria-hidden="true">
      {ICONS[glyph]}
    </svg>
  );
}

export const CardNode = memo(CardNodeImpl);
