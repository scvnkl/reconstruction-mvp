// Нить на пробке: от булавки к булавке, квадратичная кривая с провисанием и тенью.
// human — сплошная красная, algorithm — тонкая тёмно-красная, предложенная (ИИ или алгоритм) — пунктир со значком «?».
import { memo } from "react";
import { EdgeLabelRenderer, useInternalNode, type Edge, type EdgeProps } from "@xyflow/react";
import { KIND_LABEL, threadPath, type BoardThread } from "./model.ts";

export type ThreadData = {
  thread: BoardThread;
  on: boolean;
  onPick: (id: string) => void;
  /**
   * Каждая нить — два ребра. line: видимая линия поверх карточек, мышь не ловит.
   * hit: невидимая дорожка под карточками — над пробкой по нити можно кликнуть, над карточкой клик достаётся карточке.
   */
  layer: "line" | "hit";
};

export type ThreadEdgeType = Edge<ThreadData, "thread">;

/** Булавка воткнута в верхний край карточки посередине. */
const PIN_Y = 7;

function ThreadEdgeImpl({ source, target, data }: EdgeProps<ThreadEdgeType>) {
  const a = useInternalNode(source);
  const b = useInternalNode(target);
  if (!a || !b || !data) return null;
  const pa = a.internals.positionAbsolute;
  const pb = b.internals.positionAbsolute;
  const wa = a.measured.width ?? 0;
  const wb = b.measured.width ?? 0;
  const { d, midX, midY } = threadPath(pa.x + wa / 2, pa.y + PIN_Y, pb.x + wb / 2, pb.y + PIN_Y);
  const t = data.thread;
  const proposed = t.status === "proposed";
  const cls = ["thread", `thread--${t.origin}`, proposed ? "thread--proposed" : "", t.status === "rejected" ? "thread--rejected" : "", t.local ? "thread--local" : "", data.on ? "is-on" : ""]
    .filter(Boolean)
    .join(" ");
  const title = `${KIND_LABEL[t.kind]}${t.note ? `: ${t.note}` : ""}`;
  if (data.layer === "hit")
    return (
      <path className="thread-hit" d={d} onClick={() => data.onPick(t.id)} data-thread-hit={t.id}>
        <title>{title}</title>
      </path>
    );
  return (
    <>
      <g className={cls} data-thread={t.id}>
        <path className="thread-shadow" d={d} transform="translate(1.6 3.2)" />
        <path className="thread-line" d={d} />
      </g>
      {proposed && (
        <EdgeLabelRenderer>
          <button
            type="button"
            className="thread-ask nodrag nopan"
            style={{ transform: `translate(-50%, -50%) translate(${midX}px, ${midY}px)` }}
            onClick={() => data.onPick(t.id)}
            aria-label={`Предложенная нить: ${title}. Подтвердить или отклонить`}
            data-thread-ask={t.id}
          >
            ?
          </button>
        </EdgeLabelRenderer>
      )}
    </>
  );
}

export const ThreadEdge = memo(ThreadEdgeImpl);
