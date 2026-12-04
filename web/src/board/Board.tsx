// Пробковая доска (задание 08): карточки дела и нити между ними на @xyflow/react.
// Числа на распечатках считает сервер; доска только показывает их и записывает решения эксперта через API 06.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ConnectionMode,
  ControlButton,
  Controls,
  ReactFlow,
  ReactFlowProvider,
  useNodesState,
  useOnViewportChange,
  useReactFlow,
  type Viewport,
  ViewportPortal,
  type Connection,
  type NodeMouseHandler,
} from "@xyflow/react";
import "@xyflow/react/dist/base.css";
import "./board.css";
import { api } from "../api/client";
import { AUTHOR, useBoard } from "../state/board";
import { useScene } from "../state/scene";
import { ru } from "../scene/units.ts";
import { evidenceMarkers } from "../scene/caseGeometry.ts";
import type { AchMatrix, BpaResult, CaseState, CaseView, DripResult, Thread } from "../types/generated";
import { CardNode, type CardData, type CardNodeType, type ResultLine } from "./CardNode";
import { ThreadEdge, type ThreadEdgeType } from "./ThreadEdge";
import {
  absorbedSources,
  boardThreads,
  buildCards,
  CARD_SIZE,
  cardName,
  COLUMN_TITLES,
  KIND_LABEL,
  layout,
  neighbors,
  STATUS_LABEL,
  type BoardCard,
  type BoardThread,
} from "./model.ts";

const nodeTypes = { card: CardNode };
/** Сторона плитки пробки (web/public/textures/cork.svg) при масштабе 1. */
const CORK_TILE = 260;
const edgeTypes = { thread: ThreadEdge };

type PatchState = (fn: (s: CaseState) => CaseState) => void;

export function Board(props: { view: CaseView; onState: PatchState }) {
  return (
    <ReactFlowProvider>
      <BoardInner {...props} />
    </ReactFlowProvider>
  );
}

function BoardInner({ view, onState }: { view: CaseView; onState: PatchState }) {
  const c = view.case;
  const state = view.state;
  const rf = useReactFlow<CardNodeType, ThreadEdgeType>();
  const wrapRef = useRef<HTMLDivElement>(null);

  const selectedId = useScene((s) => s.selectedId);
  const select = useScene((s) => s.select);
  const bpa = useScene((s) => s.bpa);
  const drips = useScene((s) => s.drips);
  const setBpa = useScene((s) => s.setBpa);
  const setDrip = useScene((s) => s.setDrip);
  const b = useBoard();

  const [error, setError] = useState<string | null>(null);
  const [computing, setComputing] = useState<Record<string, boolean>>({});
  const [ach, setAch] = useState<AchMatrix | null>(null);
  const [marks, setMarks] = useState<Record<string, string[]>>({});

  const cards = useMemo(() => buildCards(c, state), [c, state]);
  const cardById = useMemo(() => new Map(cards.map((x) => [x.id, x])), [cards]);
  const alias = useMemo(() => absorbedSources(c), [c]);
  const threads = useMemo(() => boardThreads(c, state, cards, { hideProposed: b.hideProposed, hideRejected: true }), [c, state, cards, b.hideProposed]);
  // Раскладке нужны все нити (и неподтверждённые): связанные карточки встают рядом.
  const initial = useMemo(() => layout(cards, boardThreads(c, state, cards, { hideProposed: false, hideRejected: true })), [c, state, cards]);
  // В сцене могут выбрать источник, который на доске живёт внутри другой карточки (фото узора брызг).
  const focusId = selectedId ? (alias.get(selectedId) ?? selectedId) : null;

  // --- другое дело: сбросить доску ------------------------------------------------------------
  useEffect(() => {
    useBoard.getState().reset();
    setAch(null);
    setMarks({});
  }, [c.id]);

  // --- версии и их счёт из матрицы ACH ---------------------------------------------------------
  useEffect(() => {
    if (state.hypotheses.length === 0) return setAch(null);
    let alive = true;
    api.ach(c.id).then((m) => alive && setAch(m), () => alive && setAch(null));
    return () => {
      alive = false;
    };
  }, [c.id, state.hypotheses, state.checks]);

  // --- противоречащие фрагменты показаний: проверяет сервер ------------------------------------
  useEffect(() => {
    const items = state.clarifications.filter((x) => x.statementId);
    if (items.length === 0) return setMarks({});
    let alive = true;
    api
      .checkClaims(c.id, items.map((x) => x.claim))
      .then((res) => {
        if (!alive) return;
        const out: Record<string, string[]> = {};
        res.items.forEach((r, i) => {
          if (r.result && (r.result.status === "contradicted" || r.result.status === "source_conflict")) {
            const id = items[i].statementId!;
            out[id] = [...(out[id] ?? []), items[i].quote];
          }
        });
        setMarks(out);
      })
      .catch(() => alive && setMarks({}));
    return () => {
      alive = false;
    };
  }, [c.id, state.clarifications]);

  // --- распечатки результатов ------------------------------------------------------------------
  const compute = useCallback(
    async (card: BoardCard) => {
      if (!card.expert) return;
      const { kind, targetId } = card.expert;
      setComputing((m) => ({ ...m, [card.id]: true }));
      setError(null);
      try {
        if (kind === "chem") {
          const r = await api.runChem(c.id, { sampleId: targetId });
          useBoard.getState().setChem(targetId, r.computed as unknown as { match: null; presumptive: [] });
        } else {
          const r = await api.runBpa(c.id, { patternId: targetId });
          if (kind === "bpa") setBpa(r.computed as unknown as BpaResult);
          else setDrip(r.computed as unknown as DripResult);
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setComputing((m) => ({ ...m, [card.id]: false }));
      }
    },
    [c.id, setBpa, setDrip],
  );

  const resultOf = useCallback(
    (card: BoardCard): CardData["result"] => {
      if (!card.expert) return null;
      const { kind, targetId } = card.expert;
      if (kind === "bpa") return bpa[targetId] ? bpaLines(bpa[targetId]) : null;
      if (kind === "drip") return drips[targetId] ? dripLines(drips[targetId]) : null;
      const chem = b.chem[targetId];
      return chem ? chemLines(chem) : null;
    },
    [bpa, drips, b.chem],
  );

  const scoreOf = useCallback(
    (id: string): CardData["score"] => {
      if (!ach) return null;
      const row = ach.rows.find((r) => r.hypothesisId === id);
      const rank = ach.ranking.indexOf(id);
      return row && rank >= 0 ? { score: row.score, rank: rank + 1, of: ach.ranking.length, tie: ach.tie && rank < 2 } : null;
    },
    [ach],
  );

  // --- узлы: положение из state.cardPositions, иначе раскладка колонками ------------------------
  const visible = useMemo(() => {
    if (!focusId || b.focusDepth === 0 || !cardById.has(focusId)) return null;
    return neighbors(threads, focusId, b.focusDepth);
  }, [focusId, b.focusDepth, threads, cardById]);

  const [nodes, setNodes, onNodesChange] = useNodesState<CardNodeType>([]);
  // номер жёлтой метки улики — тот же, что у таблички в сцене (caseGeometry.evidenceMarkers)
  const markerNo = useMemo(() => new Map(evidenceMarkers(c).map((m) => [m.id, m.number])), [c]);
  useEffect(() => {
    setNodes((prev) => {
      const old = new Map(prev.map((n) => [n.id, n]));
      return cards.map((card) => {
        const was = old.get(card.id);
        return {
          ...(was ?? {}),
          id: card.id,
          type: "card" as const,
          position: was?.position ?? state.cardPositions[card.id] ?? initial[card.id],
          width: CARD_SIZE[card.type].w,
          hidden: visible ? !visible.has(card.id) : false,
          connectable: card.type !== "result",
          data: {
            card,
            on: card.id === focusId,
            linking: b.linkFrom !== null && b.linkFrom !== card.id && card.type !== "result",
            marks: marks[card.id],
            result: resultOf(card),
            computing: computing[card.id] ?? false,
            onCompute: () => void compute(card),
            score: card.type === "hypothesis" ? scoreOf(card.id) : null,
            marker: markerNo.get(card.id) ?? null,
          },
        };
      });
    });
    // state.cardPositions нужен только для первой раскладки: дальше положение живёт в узлах.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cards, initial, visible, focusId, b.linkFrom, marks, resultOf, computing, compute, scoreOf, markerNo, setNodes]);

  const pickThread = useCallback((id: string) => useBoard.getState().selectThread(id), []);
  const edges = useMemo<ThreadEdgeType[]>(
    () =>
      threads.flatMap((t) => {
        const hidden = visible ? !(visible.has(t.a) && visible.has(t.b)) : false;
        const base = { source: t.a, target: t.b, type: "thread" as const, selectable: false, focusable: false, hidden };
        return [
          { ...base, id: `hit:${t.id}`, zIndex: 0, data: { thread: t, on: false, onPick: pickThread, layer: "hit" as const } },
          { ...base, id: t.id, zIndex: 1000, data: { thread: t, on: t.id === b.threadId, onPick: pickThread, layer: "line" as const } },
        ];
      }),
    [threads, visible, b.threadId, pickThread],
  );

  // --- пробка приколота к доске, а не к экрану: фон едет и масштабируется вместе с карточками -----
  const moveCork = useCallback((vp: Viewport) => {
    const el = wrapRef.current;
    if (!el) return;
    el.style.backgroundPosition = `${vp.x}px ${vp.y}px`;
    el.style.backgroundSize = `${CORK_TILE * vp.zoom}px ${CORK_TILE * vp.zoom}px`;
  }, []);
  useOnViewportChange({ onChange: moveCork });
  useEffect(() => moveCork(rf.getViewport()), [moveCork, rf, nodes.length]);

  // --- первый вид: люди, показания и первая колонка улик в читаемом масштабе -------------------
  const placed = useRef<string | null>(null);
  useEffect(() => {
    if (placed.current === c.id || nodes.length === 0) return;
    placed.current = c.id;
    const width = wrapRef.current?.clientWidth ?? 600;
    const zoom = Math.max(0.62, Math.min(0.95, width / 800));
    void rf.setViewport({ x: 8 - 30 * zoom, y: 6 - 30 * zoom, zoom });
  }, [c.id, nodes.length, rf]);

  // --- выбор в сцене или на шкале: подсветить и прокрутить к карточке ---------------------------
  useEffect(() => {
    if (!focusId || focusId === useBoard.getState().pickedOnBoard) return;
    const n = rf.getNode(focusId);
    if (!n) return;
    const w = n.measured?.width ?? CARD_SIZE[n.data.card.type].w;
    const h = n.measured?.height ?? CARD_SIZE[n.data.card.type].h;
    void rf.setCenter(n.position.x + w / 2, n.position.y + h / 2, { zoom: Math.max(rf.getZoom(), 0.8), duration: 650 });
  }, [focusId, rf]);

  // --- действия ----------------------------------------------------------------------------------
  const onNodeClick: NodeMouseHandler<CardNodeType> = (_, node) => {
    const { linkFrom, startLink, setDraft, markPicked, selectThread } = useBoard.getState();
    if (linkFrom) {
      if (node.id !== linkFrom && node.data.card.type !== "result") setDraft({ from: linkFrom, to: node.id });
      else startLink(null);
      return;
    }
    selectThread(null);
    markPicked(node.id);
    select(node.id === focusId ? null : node.id);
  };

  const onConnect = (conn: Connection) => {
    if (!conn.source || !conn.target || conn.source === conn.target) return;
    useBoard.getState().setDraft({ from: conn.source, to: conn.target });
  };

  const onPaneClick = () => {
    const s = useBoard.getState();
    s.selectThread(null);
    s.startLink(null);
  };

  const savePositions = useCallback(() => {
    const positions = Object.fromEntries(rf.getNodes().map((n) => [n.id, { x: Math.round(n.position.x), y: Math.round(n.position.y) }]));
    api
      .saveCardPositions(c.id, positions)
      .then(() => onState((s) => ({ ...s, cardPositions: positions })))
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, [rf, c.id, onState]);

  const relayout = () => {
    setNodes((prev) => prev.map((n) => ({ ...n, position: initial[n.id] ?? n.position })));
    requestAnimationFrame(() => {
      savePositions();
      const width = wrapRef.current?.clientWidth ?? 600;
      const zoom = Math.max(0.62, Math.min(0.95, width / 800));
      void rf.setViewport({ x: 8 - 30 * zoom, y: 6 - 30 * zoom, zoom }, { duration: 500 });
    });
  };

  const replace = (t: Thread) => onState((s) => ({ ...s, threads: [...s.threads.filter((x) => x.id !== t.id), t] }));

  const decide = async (t: BoardThread, status: "confirmed" | "rejected") => {
    setError(null);
    try {
      replace(await api.updateThread(c.id, t.id, { status, note: null, author: AUTHOR }));
      useBoard.getState().selectThread(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const remove = async (t: BoardThread) => {
    setError(null);
    try {
      await api.deleteThread(c.id, t.id);
      onState((s) => ({ ...s, threads: s.threads.filter((x) => x.id !== t.id) }));
      useBoard.getState().selectThread(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const create = async (kind: Thread["kind"], note: string) => {
    const d = useBoard.getState().draft;
    if (!d) return;
    setError(null);
    try {
      const t = await api.createThread(c.id, { from: d.from, to: d.to, kind, note: note.trim() || null, author: AUTHOR });
      replace(t);
      useBoard.getState().setDraft(null);
      useBoard.getState().selectThread(t.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const nameOf = (id: string) => {
    const card = cardById.get(id);
    return card ? cardName(card) : id;
  };
  const selectedThread = threads.find((t) => t.id === b.threadId) ?? null;
  const selectedCard = focusId ? cardById.get(focusId) : undefined;
  const columnHeads = useMemo(() => {
    const heads: { title: string; x: number; y: number }[] = [];
    COLUMN_TITLES.forEach((title, col) => {
      const first = cards.find((x) => x.column === col);
      if (title && first) heads.push({ title, x: initial[first.id].x, y: initial[first.id].y - 34 });
    });
    return heads;
  }, [cards, initial]);
  const proposedCount = threads.filter((t) => t.status === "proposed").length;

  return (
    <div className="board" data-linking={b.linkFrom ? "true" : undefined}>
      <div className="board-bar" role="toolbar" aria-label="Доска">
        {b.linkFrom ? (
          <p className="board-hint" role="status">
            Нить от «{nameOf(b.linkFrom)}»: выберите вторую карточку.
            <button type="button" className="link" onClick={() => b.startLink(null)}>
              Отмена
            </button>
          </p>
        ) : (
          <button
            type="button"
            className="bbtn bbtn--red"
            disabled={!selectedCard || selectedCard.type === "result"}
            onClick={() => selectedCard && b.startLink(selectedCard.id)}
            title={selectedCard ? "Протянуть нить от выбранной карточки" : "Сначала выберите карточку"}
            data-testid="start-link"
          >
            Протянуть нить
          </button>
        )}
        <label className="bcheck">
          <input type="checkbox" checked={b.hideProposed} onChange={(e) => b.setHideProposed(e.target.checked)} data-testid="hide-proposed" />
          Скрыть неподтверждённые{proposedCount > 0 && !b.hideProposed ? ` (${proposedCount})` : ""}
        </label>
        <label className="bselect">
          <span>Показать</span>
          <select value={b.focusDepth} onChange={(e) => b.setFocusDepth(Number(e.target.value) as 0 | 1 | 2)} data-testid="focus-depth">
            <option value={0}>все карточки</option>
            <option value={1}>связанное: 1 шаг</option>
            <option value={2}>связанное: 2 шага</option>
          </select>
        </label>
      </div>
      <div className="board-cork" ref={wrapRef}>
      {b.focusDepth > 0 && !selectedCard && <p className="board-hint board-hint--float">Выберите карточку: покажу связанное с ней.</p>}

      <ReactFlow<CardNodeType, ThreadEdgeType>
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={onNodesChange}
        onNodeClick={onNodeClick}
        onNodeDragStop={savePositions}
        onConnect={onConnect}
        onPaneClick={onPaneClick}
        connectionMode={ConnectionMode.Loose}
        connectionRadius={48}
        connectionLineStyle={{ stroke: "#c0392b", strokeWidth: 2.4 }}
        minZoom={0.3}
        maxZoom={1.6}
        panOnScroll
        zoomOnScroll={false}
        zoomOnPinch
        selectNodesOnDrag={false}
        elevateNodesOnSelect={false}
        proOptions={{ hideAttribution: true }}
        aria-label="Пробковая доска дела"
      >
        <ViewportPortal>
          {columnHeads.map((h) => (
            <p key={h.title} className="board-col label" style={{ transform: `translate(${h.x}px, ${h.y}px)` }}>
              {h.title}
            </p>
          ))}
        </ViewportPortal>
        <Controls showInteractive={false} position="bottom-right" aria-label="Масштаб доски">
          <ControlButton onClick={relayout} title="Разложить заново" aria-label="Разложить заново" data-testid="relayout">
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M2 2h5v5H2zM9 2h5v5H9zM2 9h5v5H2zM9 9h5v5H9z" />
            </svg>
          </ControlButton>
        </Controls>
      </ReactFlow>

      <Legend />
      {error && (
        <p className="board-error" role="alert">
          {error}
        </p>
      )}
      {selectedThread && (
        <ThreadPanel
          t={selectedThread}
          from={nameOf(selectedThread.a)}
          to={nameOf(selectedThread.b)}
          onClose={() => b.selectThread(null)}
          onDecide={decide}
          onDelete={remove}
        />
      )}
      {b.draft && (
        <LinkDialog
          from={nameOf(b.draft.from)}
          to={nameOf(b.draft.to)}
          onCancel={() => b.setDraft(null)}
          onCreate={create}
        />
      )}
      </div>
    </div>
  );
}

// --- распечатки ------------------------------------------------------------------------------------

function bpaLines(r: BpaResult): { lines: ResultLine[]; note?: string } {
  const [lo, hi] = r.heightRangeMm;
  return {
    lines: [
      { label: "высота", value: `${ru(lo / 1000)}–${ru(hi / 1000)} м` },
      { label: "пятен", value: String(r.stainIds.length) },
      { label: "интервал", value: "5–95 %" },
      { label: "прогонов", value: String(r.samples) },
    ],
    note: r.warnings[0],
  };
}

function dripLines(r: DripResult): { lines: ResultLine[] } {
  return {
    lines: [
      { label: "направление", value: `${ru(r.angleDegFromX, 0)}° от оси X` },
      { label: "согласованность R", value: ru(r.resultantLength) },
      { label: "капель", value: String(r.stainIds.length) },
    ],
  };
}

const VERDICT: Record<string, string> = { match: "совпадает", possible: "возможно", not_detected: "не найдено" };
const TEST: Record<string, string> = {
  kastle_meyer: "Кастле-Майер",
  luminol: "люминол",
  leucomalachite_green: "лейкомалахит",
  tetramethylbenzidine: "ТМБ",
};
const PRESUMPTIVE: Record<string, string> = {
  positive: "положительная",
  negative: "отрицательная",
  inconclusive: "неясно",
  conflict: "противоречие",
  none: "нет данных",
};

function chemLines(r: { match: { hits: { name: string; score: number; verdict: string }[]; libraryNote: string | null } | null; presumptive: { test: string; result: string; meaning: string }[] }) {
  const lines: ResultLine[] = [];
  r.match?.hits.slice(0, 3).forEach((h) => lines.push({ label: h.name, value: `${ru(h.score)} ${VERDICT[h.verdict] ?? h.verdict}` }));
  r.presumptive.forEach((p) => lines.push({ label: TEST[p.test] ?? p.test, value: PRESUMPTIVE[p.result] ?? p.result }));
  if (lines.length === 0) lines.push({ label: "результат", value: "нет данных" });
  return { lines, note: r.presumptive[0]?.meaning ?? r.match?.libraryNote ?? undefined };
}

// --- панели -----------------------------------------------------------------------------------------

const ORIGIN: Record<Thread["origin"], string> = { human: "протянул эксперт", algorithm: "предложил алгоритм", ai: "предложил ИИ" };
const STATUS: Record<Thread["status"], string> = { proposed: "ждёт решения эксперта", confirmed: "подтверждена", rejected: "отклонена" };

function ThreadPanel(props: {
  t: BoardThread;
  from: string;
  to: string;
  onClose: () => void;
  onDecide: (t: BoardThread, s: "confirmed" | "rejected") => void;
  onDelete: (t: BoardThread) => void;
}) {
  const { t } = props;
  const [busy, setBusy] = useState(false);
  const run = (fn: () => unknown) => async () => {
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };
  return (
    <aside className="board-panel" aria-label="Нить" data-testid="thread-panel">
      <header>
        <p className="label">Нить, {KIND_LABEL[t.kind]}</p>
        <button type="button" className="board-x" onClick={props.onClose} aria-label="Закрыть">
          ×
        </button>
      </header>
      <h3>
        {props.from} <span aria-hidden="true">↔</span> {props.to}
      </h3>
      {t.note && <p className="board-panel-note">{t.note}</p>}
      <p className="board-panel-meta">
        {ORIGIN[t.origin]}; {STATUS[t.status]}
        {t.confirmedBy ? `, ${t.confirmedBy}` : ""}
        {t.confirmedAt ? ` ${new Date(t.confirmedAt).toLocaleString("ru-RU", { dateStyle: "short", timeStyle: "short" })}` : ""}
      </p>
      {t.status === "proposed" && (
        <>
          <p className="board-panel-why">
            {t.kind === "same_entity" ? "Отождествить человека может только эксперт. " : ""}
            Пока нить не подтверждена, агенты её не видят.
          </p>
          <div className="board-panel-actions">
            <button type="button" className="bbtn bbtn--red" disabled={busy} onClick={run(() => props.onDecide(t, "confirmed"))} data-testid="confirm-thread">
              Подтвердить
            </button>
            <button type="button" className="bbtn" disabled={busy} onClick={run(() => props.onDecide(t, "rejected"))} data-testid="reject-thread">
              Отклонить
            </button>
          </div>
        </>
      )}
      {t.status === "confirmed" && t.origin !== "human" && !t.local && (
        <div className="board-panel-actions">
          <button type="button" className="bbtn" disabled={busy} onClick={run(() => props.onDecide(t, "rejected"))} data-testid="reject-thread">
            Отклонить
          </button>
        </div>
      )}
      {t.own && (
        <div className="board-panel-actions">
          <button type="button" className="bbtn" disabled={busy} onClick={run(() => props.onDelete(t))} data-testid="delete-thread">
            Удалить мою нить
          </button>
        </div>
      )}
      {t.origin === "human" && !t.own && <p className="board-panel-why">Нить из материалов дела: её не удаляют.</p>}
      {t.local && <p className="board-panel-why">Распечатка расчёта и её исходные данные: эту связь рисует доска.</p>}
    </aside>
  );
}

const KINDS = Object.keys(KIND_LABEL) as Thread["kind"][];

function LinkDialog(props: { from: string; to: string; onCancel: () => void; onCreate: (kind: Thread["kind"], note: string) => Promise<void> }) {
  const [kind, setKind] = useState<Thread["kind"]>("relates");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const noteRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => noteRef.current?.focus(), []);
  return (
    <form
      className="board-panel board-panel--dialog"
      aria-label="Новая нить"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        try {
          await props.onCreate(kind, note);
        } finally {
          setBusy(false);
        }
      }}
      onKeyDown={(e) => e.key === "Escape" && props.onCancel()}
      data-testid="link-dialog"
    >
      <header>
        <p className="label">Новая нить</p>
        <button type="button" className="board-x" onClick={props.onCancel} aria-label="Отмена">
          ×
        </button>
      </header>
      <h3>
        {props.from} <span aria-hidden="true">↔</span> {props.to}
      </h3>
      <label className="board-field">
        <span className="label">Вид</span>
        <select value={kind} onChange={(e) => setKind(e.target.value as Thread["kind"])} data-testid="link-kind">
          {KINDS.map((k) => (
            <option key={k} value={k}>
              {KIND_LABEL[k]}
            </option>
          ))}
        </select>
      </label>
      <label className="board-field">
        <span className="label">Заметка</span>
        <textarea ref={noteRef} rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Почему эти карточки связаны" data-testid="link-note" />
      </label>
      <div className="board-panel-actions">
        <button type="submit" className="bbtn bbtn--red" disabled={busy} data-testid="create-thread">
          Протянуть
        </button>
        <button type="button" className="bbtn" onClick={props.onCancel}>
          Отмена
        </button>
      </div>
    </form>
  );
}

function Legend() {
  const pins: [string, string][] = [
    ["fact", STATUS_LABEL.fact],
    ["computed", STATUS_LABEL.computed],
    ["ai", STATUS_LABEL.ai],
    ["unknown", STATUS_LABEL.unknown],
  ];
  return (
    <details className="board-legend">
      <summary className="label">Условные знаки</summary>
      <ul>
        {pins.map(([k, label]) => (
          <li key={k}>
            <i className={`legend-pin pin--${k}`} aria-hidden="true" />
            {label}
          </li>
        ))}
        <li>
          <i className="legend-line legend-line--human" aria-hidden="true" />
          нить эксперта
        </li>
        <li>
          <i className="legend-line legend-line--algorithm" aria-hidden="true" />
          нить алгоритма
        </li>
        <li>
          <i className="legend-line legend-line--proposed" aria-hidden="true" />
          предложена, ждёт решения
        </li>
      </ul>
    </details>
  );
}
