// Контекстная панель справа: один предмет проверки — объект, материал, основание оценки, фрагмент плана или связь.
// Открывается явным действием (клик по метке, ячейке, карточке, ссылке), закрывается крестиком или Esc;
// фокус клавиатуры возвращается туда, откуда её открыли. Действия панели ведут только туда, где есть данные дела.
import { useEffect, useMemo, useRef, useState } from "react";
import { api, mediaUrl } from "../api/client";
import { inspect, navigate, openInScene } from "../app/navigate";
import { hasWebGL } from "../scene/modes";
import { showIn3d, showOnPlan } from "../workspace/placeSwitch";
import { PlanLegend, SitePlan } from "../app/SitePlan";
import { ThreadDetail } from "../board/ThreadDetail";
import { KIND_LABEL } from "../board/model";
import { buildLines, PHYS, PhysicsDetail, REVIEW, ReviewDetail } from "../panels/MatrixPanel";
import { useAnalysis } from "../state/analysis";
import { useInspector, type InspectorItem } from "../state/inspector";
import { splitCell } from "../state/route.ts";
import { sceneIdOf, useScene } from "../state/scene";
import { useWorkspace } from "../state/workspace";
import { confirmedThreads, evidenceMarkers, labelOf, positionOf } from "../scene/caseGeometry.ts";
import { useCaseEdit, usePlacing } from "../state/edit";
import { startMove, startNewMark } from "../workspace/marking";
import { ConfirmDelete, MarkForm, SourceForm } from "./EditForms";
import { FurnitureEdit } from "./FurnitureEdit";
import { ScenarioPanel } from "./ScenarioPanel";
import { movable } from "../workspace/furniture";
import { fmtBytes, fmtWhen, metres } from "./materials";
import { sourcesFor } from "../scene/sources";
import { clockAt } from "../scene/units.ts";
import type { Case, CaseState, Hypothesis, Source } from "../types/generated";
import { canOpenInScene, canShowOnPlan, claimTargets, expertTargets, isZone, mainTarget, placeTargets } from "./basis.ts";
import { MARK, nameOf, num, RESULT, SOURCE_TYPE } from "./labels";
import { Status } from "./Status";
import { useLive } from "./Teletype";

type OnState = (fn: (s: CaseState) => CaseState) => void;

const KIND_TITLE: Record<InspectorItem["kind"], string> = {
  object: "Объект дела",
  source: "Материал дела",
  basis: "Основание оценки",
  plan: "На плане",
  thread: "Связь",
  mark: "Новая метка улики",
  scenario: "Сценарий событий",
};

export function Inspector({ c, state, onState }: { c: Case; state: CaseState; onState: OnState }) {
  const item = useInspector((s) => s.item);
  const back = useInspector((s) => s.back);
  const close = useInspector((s) => s.close);
  const ref = useRef<HTMLElement>(null);

  // Esc закрывает панель (если фокус не в поле ввода с собственным Esc)
  useEffect(() => {
    if (!item) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const el = e.target as HTMLElement | null;
      if (el?.closest?.("[role=dialog], .board-panel--dialog")) return;
      e.preventDefault();
      close();
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [item, close]);

  // новое содержимое — фокус на заголовок панели, чтобы читалось с клавиатуры и экранным диктором
  const key = item ? JSON.stringify(item) : "";
  useEffect(() => {
    if (!item) return;
    ref.current?.querySelector<HTMLElement>("#inspector-title")?.focus({ preventScroll: true });
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!item) return null;
  return (
    <aside className="inspector" ref={ref} data-inspector aria-labelledby="inspector-title" data-testid="inspector" data-kind={item.kind}>
      <header className="inspector-head">
        {back ? (
          <button type="button" className="inspector-back" onClick={() => useInspector.getState().open(back)} data-testid="inspector-back">
            ← {backLabel(c, back)}
          </button>
        ) : (
          <p className="label">{KIND_TITLE[item.kind]}</p>
        )}
        <button type="button" className="inspector-close" onClick={close} aria-label="Закрыть панель (Esc)" title="Закрыть (Esc)" data-testid="inspector-close">
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M3.5 3.5l9 9M12.5 3.5l-9 9" />
          </svg>
        </button>
      </header>
      <div className="inspector-body" key={key}>
        {item.kind === "object" && <ObjectView c={c} state={state} id={item.id} />}
        {item.kind === "source" && <SourceView c={c} state={state} id={item.id} />}
        {item.kind === "basis" && <BasisView c={c} state={state} cell={item.cell} />}
        {item.kind === "plan" && <PlanView c={c} item={item} />}
        {item.kind === "thread" && <ThreadDetail c={c} state={state} onState={onState} id={item.id} />}
        {item.kind === "mark" && <NewMarkView c={c} />}
        {item.kind === "scenario" && <ScenarioPanel c={c} state={state} onState={onState} />}
      </div>
    </aside>
  );
}

function backLabel(c: Case, b: InspectorItem): string {
  if (b.kind === "basis") return `основание ${splitCell(b.cell).h}`;
  if (b.kind === "object") return nameOf(c, b.id);
  if (b.kind === "source") return "материал";
  if (b.kind === "thread") return "связь";
  if (b.kind === "mark") return "новая метка";
  if (b.kind === "scenario") return "сценарий";
  return "план";
}

/** Куда вернуться после «Открыть в сцене»: подпись по тому, откуда ушли. */
function returnLabel(): string | undefined {
  const w = useWorkspace.getState();
  if (w.section === "place") return undefined;
  if (w.section === "versions") return w.cell ? `Вернуться к проверке ${splitCell(w.cell).h}` : "Вернуться к версиям";
  if (w.section === "materials") return "Вернуться к материалам дела";
  return "Вернуться к отчёту";
}

/** Открыть экспертизу по узору или пробе: раздел «Материалы дела», вид «Экспертизы». */
function openExpert(id: string) {
  navigate({ section: "materials", view: "expert", sel: id }, "push");
}

function Tag({ c, id }: { c: Case; id: string }) {
  const n = useMemo(() => evidenceMarkers(c).find((m) => m.id === id)?.number, [c, id]);
  return n ? <span className="tag ins-tag">{n}</span> : null;
}

// --- объект -------------------------------------------------------------------------------------------

const OBJECT_KIND = (c: Case, id: string): string => {
  if (c.patterns.some((p) => p.id === id)) return "след крови";
  if (c.samples.some((s) => s.id === id)) return "проба";
  const o = c.objects.find((x) => x.id === id);
  if (o) return o.kind === "person" ? "человек" : "предмет";
  if (c.places.some((p) => p.id === id)) return "место";
  if (c.furniture.some((f) => f.id === id)) return "обстановка";
  if (c.openings.some((o) => o.id === id)) return "проём";
  return "запись дела";
};

function ObjectView({ c, state, id: raw }: { c: Case; state: CaseState; id: string }) {
  const id = sceneIdOf(raw) as string;
  const section = useWorkspace((s) => s.section);
  const placeView = useWorkspace((s) => s.placeView);
  // объёмная сцена есть: WebGL работает и сцена не ушла в план из-за сбоя
  const modeReason = useScene((s) => s.modeReason);
  const sceneMode = useScene((s) => s.activeMode);
  const three = useMemo(hasWebGL, []) && sceneMode !== "plan";
  const { own, reload } = useCaseEdit();
  const [editing, setEditing] = useState(false);
  const moving = usePlacing((s) => s.placing?.mode === "move" && s.placing.id === id);
  if (c.sources.some((s) => s.id === id)) return <SourceView c={c} state={state} id={id} />;
  const hyp = state.hypotheses.find((h) => h.id === id);
  if (hyp)
    return (
      <div className="ins-object">
        <h3 id="inspector-title" tabIndex={-1}>
          {hyp.id}: {hyp.title}
        </h3>
        {hyp.narrative && <p className="ins-quote">{hyp.narrative}</p>}
        <div className="ins-actions">
          <button type="button" className="btn btn--line" onClick={() => navigate({ section: "versions", view: "matrix" }, "push")}>
            Открыть в матрице версий
          </button>
        </div>
      </div>
    );
  const item: InspectorItem = { kind: "object", id };
  const label = labelOf(c, id) === id ? nameOf(c, id) : labelOf(c, id);
  const sources = sourcesFor(c, id);
  const threads = confirmedThreads(c, state.threads).filter((t) => t.from === id || t.to === id);
  const pos = positionOf(c, id);
  const onPlan = pos !== null || isZone(c, id);
  const experts = expertTargets(c, id);
  const here = section === "place";
  // метка своего дела: правится здесь же (задание 22)
  const mark = c.objects.find((o) => o.id === id && o.kind === "item");
  const editable = own && mark !== undefined;
  // мебель своего дела: переставить, повернуть, поставить на другую (задание 23)
  const furn = c.furniture.find((f) => f.id === id);
  return (
    <div className="ins-object" data-object={id}>
      <h3 id="inspector-title" tabIndex={-1}>
        <Tag c={c} id={id} />
        {label}
      </h3>
      <p className="muted ins-kind">
        {OBJECT_KIND(c, id)}
        {!onPlan && " · на плане помещения не показан: точки в деле нет"}
      </p>
      {editable && mark.pointMm && !editing && (
        <p className="muted ins-point" data-testid="mark-point">
          {metres(mark.pointMm[0])} вправо и {metres(mark.pointMm[2])} вниз от угла плана, {Math.round(mark.pointMm[1] / 10)} см над полом
        </p>
      )}
      {mark?.note && !editing && <p className="ins-quote">{mark.note}</p>}
      {editable &&
        (editing ? (
          <MarkForm c={c} mark={mark} onDone={() => setEditing(false)} onCancel={() => setEditing(false)} />
        ) : (
          <div className="ins-actions ins-edit" data-testid="mark-edit">
            <button type="button" className="btn btn--line" onClick={() => setEditing(true)} data-testid="mark-change">
              Изменить
            </button>
            <button type="button" className="btn btn--line" aria-pressed={moving} onClick={() => startMove(mark.id, mark.label)} data-testid="mark-move">
              Перенести на плане
            </button>
            <ConfirmDelete
              what="метку"
              testid="mark-delete"
              run={async () => {
                await api.deleteMark(c.id, mark.id);
                useInspector.getState().clear();
                useScene.getState().select(null);
                await reload();
              }}
            />
          </div>
        ))}
      {own && furn && movable(furn) && <FurnitureEdit c={c} f={furn} />}
      {!own && furn && movable(furn) && (
        <p className="muted ins-note" data-testid="furniture-readonly">
          Переставлять мебель можно в своём деле из скана; показательное дело только читается.
        </p>
      )}
      <section className="ins-block">
        <h4>Материалы ({sources.length})</h4>
        {sources.length ? <SourceList c={c} sources={sources} from={item} /> : <p className="muted">Материалов к этой записи нет.</p>}
      </section>
      {threads.length > 0 && (
        <section className="ins-block">
          <h4>Связи ({threads.length})</h4>
          <ul className="ins-list">
            {threads.map((t) => {
              const other = t.from === id ? t.to : t.from;
              return (
                <li key={t.id}>
                  <button type="button" className="ins-link" onClick={() => useInspector.getState().open({ kind: "thread", id: t.id }, { from: item })}>
                    {nameOf(c, other) === other ? labelOf(c, other) : nameOf(c, other)}
                  </button>
                  <span className="muted"> — {KIND_LABEL[t.kind]}</span>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      <div className="ins-actions">
        {/* в разделе «Место происшествия» — показать улику в другом виде того же поля; из других разделов — фрагмент плана и сцена с возвратом */}
        {onPlan && here && placeView === "3d" && (
          <button type="button" className="btn btn--line" data-testid="show-on-plan" onClick={() => showOnPlan(id)}>
            Показать на плане
          </button>
        )}
        {onPlan && here && placeView === "plan" &&
          (three ? (
            <button type="button" className="btn btn--accent" data-testid="show-in-3d" onClick={() => showIn3d(id)}>
              Показать в 3D
            </button>
          ) : (
            <p className="muted ins-note" data-testid="no-3d">
              Объёмная сцена недоступна{modeReason ? `: ${modeReason}` : ""}. Улика отмечена на плане.
            </p>
          ))}
        {onPlan && !here && (
          <button
            type="button"
            className="btn btn--line"
            data-testid="show-on-plan"
            onClick={() => useInspector.getState().open({ kind: "plan", ...placeTargets(c, [id]), title: label, back: returnLabel() }, { from: item })}
          >
            Посмотреть на плане
          </button>
        )}
        {onPlan && !here && (
          <button type="button" className="btn btn--accent" data-testid="open-in-scene" onClick={() => openInScene({ sel: id }, returnLabel())}>
            Открыть в сцене
          </button>
        )}
        {experts.map((x) => (
          <button key={x} type="button" className="btn btn--line" onClick={() => openExpert(x)} data-testid="open-expert">
            Экспертиза: {nameOf(c, x)}
          </button>
        ))}
        {!(section === "materials" && useWorkspace.getState().materialsView === "board") && (
          <button type="button" className="btn btn--quiet" onClick={() => navigate({ section: "materials", view: "board", sel: id }, "push")}>
            На схеме связей
          </button>
        )}
      </div>
    </div>
  );
}

function SourceList({ sources, from }: { c?: Case; sources: Source[]; from: InspectorItem }) {
  return (
    <ul className="ins-list ins-sources">
      {sources.map((s) => (
        <li key={s.id}>
          <button type="button" className="ins-link" onClick={() => useInspector.getState().open({ kind: "source", id: s.id }, { from })} data-chip={s.id}>
            {s.label}
          </button>
          <span className="muted">
            {" "}
            — {SOURCE_TYPE[s.type] ?? s.type}, надёжность <span className="num">{num(s.reliabilityWeight, 1)}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

// --- материал ------------------------------------------------------------------------------------------

function SourceView({ c, state, id }: { c: Case; state: CaseState; id: string }) {
  const { own, reload } = useCaseEdit();
  const [editing, setEditing] = useState(false);
  const s = c.sources.find((x) => x.id === id);
  // чип записи, а не материала (узор, проба): карточка объекта с его материалами
  if (!s) return <ObjectView c={c} state={state} id={id} />;
  const item: InspectorItem = { kind: "source", id };
  // к чему материал относится: метки, предметы, люди, места, у которых он есть среди материалов
  const related = [...c.patterns, ...c.objects.filter((o) => o.kind === "item"), ...c.samples, ...c.objects.filter((o) => o.kind === "person")]
    .map((x) => x.id)
    .filter((x) => sourcesFor(c, x).some((y) => y.id === id));
  const experts = expertTargets(c, id);
  return (
    <div data-testid="source-sheet">
      {editing ? (
        <>
          <h3 id="inspector-title" tabIndex={-1}>
            {s.label}
          </h3>
          <SourceForm c={c} s={s} onDone={() => setEditing(false)} />
        </>
      ) : (
        <SourceBody c={c} s={s} />
      )}
      {own && !editing && (
        <div className="ins-actions ins-edit" data-testid="source-edit">
          <button type="button" className="btn btn--line" onClick={() => setEditing(true)} data-testid="source-change">
            Изменить
          </button>
          <ConfirmDelete
            what="материал"
            testid="source-delete"
            run={async () => {
              await api.deleteSource(c.id, s.id);
              useInspector.getState().clear();
              await reload();
            }}
          />
        </div>
      )}
      {related.length > 0 && (
        <section className="ins-block">
          <h4>К чему относится</h4>
          <ul className="ins-list">
            {related.map((x) => (
              <li key={x}>
                <button type="button" className="ins-link" onClick={() => inspect(x, item)}>
                  <Tag c={c} id={x} />
                  {labelOf(c, x)}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {experts.length > 0 && (
        <div className="ins-actions">
          {experts.map((x) => (
            <button key={x} type="button" className="btn btn--line" onClick={() => openExpert(x)} data-testid="open-expert">
              Экспертиза: {nameOf(c, x)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function SourceBody({ c, s }: { c: Case; s: Source }) {
  const statement = c.statements.find((x) => x.sourceId === s.id);
  // Пустой или повреждённый файл фото: вместо значка сломанной картинки — понятная строка.
  const [broken, setBroken] = useState<string | null>(null);
  return (
    <article className="sheet-source" data-source={s.id}>
      <h3 id="inspector-title" tabIndex={-1}>
        {s.label}
      </h3>
      <dl className="ins-facts">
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
            <dt>{s.type === "photo" || s.type === "video" ? "Снят" : "Получен"}</dt>
            <dd>{fmtWhen(s.capturedAt)}</dd>
          </div>
        )}
        {s.addedAt && (
          <div>
            <dt>Загружен</dt>
            <dd>{fmtWhen(s.addedAt)}</dd>
          </div>
        )}
        {s.fileName && (
          <div>
            <dt>Файл</dt>
            <dd className="ins-file">
              {s.fileName}
              {s.bytes != null && <span className="muted">, {fmtBytes(s.bytes)}</span>}
            </dd>
          </div>
        )}
        <div>
          <dt>Код</dt>
          <dd className="code">{s.id}</dd>
        </div>
        {s.sha256 && (
          <div className="ins-hash">
            <dt>SHA-256</dt>
            <dd className="code" data-testid="source-sha">
              {s.sha256}
            </dd>
          </div>
        )}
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
          {s.type === "video" && broken !== s.asset && (
            <video className="sheet-img" src={mediaUrl(c.id, s.asset)} controls preload="metadata" onError={() => setBroken(s.asset ?? null)} data-testid="source-video" />
          )}
          {broken === s.asset && (
            <span className="muted" data-testid="asset-broken">
              {s.type === "video"
                ? "Браузер не воспроизводит это видео (кодек или формат). Оригинал сохранён как есть: откройте или скачайте его по ссылке. "
                : /\.(heic|heif)$/i.test(s.asset)
                  ? "Браузер не показывает HEIC. Оригинал сохранён как есть: откройте его по ссылке. "
                  : "Файл оригинала не открывается: он пуст или повреждён. Запись материала выше остаётся в силе. "}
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

// --- основание оценки ----------------------------------------------------------------------------------

function BasisView({ c, state, cell }: { c: Case; state: CaseState; cell: string }) {
  const { h, line } = splitCell(cell);
  const ach = useAnalysis((s) => s.ach);
  const phys = useAnalysis((s) => s.phys);
  const reviews = useAnalysis((s) => s.reviews);
  const hyp = state.hypotheses.find((x) => x.id === h);
  if (!hyp) return <p className="muted">Версии {h} в деле больше нет.</p>;
  if (line === PHYS) {
    const p = phys?.plans.find((x) => x.hypothesisId === h);
    return p ? <PhysicsDetail c={c} p={p} title={hyp.title} /> : <p className="muted">Считаю физику события…</p>;
  }
  if (line === REVIEW) {
    const r = reviews?.find((x) => x.hypothesisId === h);
    return r ? <ReviewBasis c={c} hyp={hyp} /> : <p className="muted">Сверяю версию с уликами…</p>;
  }
  if (!ach) return <p className="muted">Считаю матрицу…</p>;
  const hit = buildLines(c, state.hypotheses, ach)
    .map((l) => ({ l, x: l.by[h] }))
    .find((y) => y.x?.p.id === line);
  if (!hit) return <p className="muted">Этой проверки в матрице больше нет.</p>;
  const { p, cell: ac } = hit.x;
  const m = MARK[ac.mark];
  const res = RESULT[ac.result.status];
  const targets = claimTargets(c, p.claim);
  const item: InspectorItem = { kind: "basis", cell };
  const sources = c.sources.filter((s) => ac.result.sourceIds.includes(s.id));
  const back = `Вернуться к проверке ${h}`;
  const sel = mainTarget(targets);
  return (
    <div className="ins-basis" data-testid="cell-detail" data-cell={cell}>
      <h3 id="inspector-title" tabIndex={-1}>
        {h}: <Status tone={m.tone} text={m.text} />
      </h3>
      <p className="ins-claim" data-testid="basis-claim">
        <span className="label">Утверждение</span>
        {hit.l.text}
      </p>
      <section className="ins-block">
        <h4>Что предполагает версия</h4>
        <p>
          «{hyp.title}» ждёт, что утверждение <b>{p.expect ? "верно" : "неверно"}</b>.{p.rationale ? ` ${p.rationale}` : ""}
        </p>
      </section>
      <section className="ins-block">
        <h4>Что зафиксировано</h4>
        <p>
          <Status {...res} /> {ac.result.reason}
        </p>
        <p className="muted ins-logic">
          Версия ждёт «{p.expect ? "верно" : "неверно"}», материалы — «{res.text}»: отсюда «{m.text}»
          {ac.mark === "I" ? `; вес улики ${num(ac.weight, 1)}` : ""}.
        </p>
      </section>
      <section className="ins-block">
        <h4>На чём основано ({sources.length})</h4>
        {sources.length ? <SourceList c={c} sources={sources} from={item} /> : <p className="muted">Материалов нет — поэтому «?».</p>}
      </section>
      {(canShowOnPlan(targets) || targets.t !== null) && (
        <section className="ins-block">
          <h4>Где и когда</h4>
          <p className="muted">
            {[
              ...targets.ids.map((x) => labelOf(c, x)),
              ...targets.zones.map((z) => `зона «${labelOf(c, z).split(",")[0]}» (приблизительно)`),
            ].join("; ") || "в помещении не показывается"}
            {targets.span
              ? `; время: ${clockAt(c.startClock, targets.span[0])}–${clockAt(c.startClock, targets.span[1])}`
              : targets.t !== null
                ? `; время: ${clockAt(c.startClock, targets.t)}`
                : "; время утверждением не задано"}
          </p>
        </section>
      )}
      <div className="ins-actions">
        {canShowOnPlan(targets) && (
          <button
            type="button"
            className="btn btn--line"
            data-testid="show-on-plan"
            onClick={() => useInspector.getState().open({ kind: "plan", ids: targets.ids, zones: targets.zones, title: hit.l.text, h, t: targets.t, back }, { from: item })}
          >
            Посмотреть на плане
          </button>
        )}
        {canOpenInScene(targets) && (
          <button type="button" className="btn btn--accent" data-testid="open-in-scene" onClick={() => openInScene({ sel, h, t: targets.t }, back)}>
            Открыть в сцене
          </button>
        )}
      </div>
    </div>
  );
}

/** Сверка версии с уликами в панели: слова криминалиста, вывод алгоритма и ответ ИИ (хранится в useAnalysis). */
function ReviewBasis({ c, hyp }: { c: Case; hyp: Hypothesis }) {
  const h = hyp.id;
  const r = useAnalysis((s) => s.reviews?.find((x) => x.hypothesisId === h));
  const ai = useAnalysis((s) => s.asked[h]);
  // ответ сверки дожидаемся и после закрытия панели: он сохранится в useAnalysis
  const live = useLive({ abortOnUnmount: false });
  const [tapeOpen, setTapeOpen] = useState(false);
  if (!r) return null;
  async function ask() {
    const set = useAnalysis.getState().setAsked;
    set(h, "busy");
    setTapeOpen(true);
    const ran = await live.run((onEvent, signal) => api.reviewVersionLive(c.id, h, onEvent, signal));
    if (!ran.ok) {
      if (ran.error) set(h, new Error(ran.error));
      return;
    }
    const res = ran.value;
    live.finish(
      res.llmStatus === "off" || res.llmStatus === "unavailable"
        ? { tone: "manual", text: "ИИ недоступен — ручной режим" }
        : res.ai
          ? { tone: "ok", text: "страж принял ответ" }
          : { tone: "bad", text: "страж отклонил ответ ИИ" },
    );
    set(h, res);
  }
  // лента уходит, когда допечатан итог; ошибка остаётся в ленте с кнопкой «Повторить»
  return <ReviewDetail c={c} r={r} h={hyp} ai={ai} onAsk={ask} tape={live.tape} tapeOpen={tapeOpen} onSettled={() => live.tape.status === "done" && setTapeOpen(false)} />;
}

// --- фрагмент плана --------------------------------------------------------------------------------------

function PlanView({ c, item }: { c: Case; item: Extract<InspectorItem, { kind: "plan" }> }) {
  const selected = useScene((s) => s.selectedId);
  const markers = useMemo(() => evidenceMarkers(c), [c]);
  const sel = item.ids[0] ?? item.zones[0] ?? null;
  const inScene = useWorkspace((s) => s.section === "place" && s.placeView === "3d");
  return (
    <div className="ins-plan" data-testid="plan-fragment">
      <h3 id="inspector-title" tabIndex={-1}>
        {item.title}
      </h3>
      <div className="ins-plan-sheet">
        <SitePlan c={c} focus={{ ids: item.ids, zones: item.zones }} crop selectedId={sceneIdOf(selected)} onPick={(id) => inspect(id, item)} label={`Фрагмент плана: ${item.title}`} />
      </div>
      <PlanLegend zones={item.zones.length > 0} />
      <ul className="ins-list">
        {item.ids.map((x) => (
          <li key={x}>
            {markers.some((m) => m.id === x) ? <Tag c={c} id={x} /> : null}
            {labelOf(c, x)}
          </li>
        ))}
        {item.zones.map((z) => (
          <li key={z}>
            зона «{labelOf(c, z).split(",")[0]}» — место известно до зоны, а не до точки
          </li>
        ))}
      </ul>
      {!inScene && (
        <div className="ins-actions">
          <button type="button" className="btn btn--accent" data-testid="open-in-scene" onClick={() => openInScene({ sel, h: item.h ?? undefined, t: item.t ?? undefined }, item.back ?? returnLabel())}>
            Открыть в сцене
          </button>
        </div>
      )}
    </div>
  );
}

// --- новая метка ---------------------------------------------------------------------------------------------

/** Новая метка улики своего дела: точка — щелчком по плану или координатами, остальное — в форме. */
function NewMarkView({ c }: { c: Case }) {
  const placing = usePlacing((s) => s.placing);
  const point = usePlacing((s) => s.point);
  return (
    <div className="ins-object" data-testid="new-mark">
      <h3 id="inspector-title" tabIndex={-1}>
        Метка улики на плане
      </h3>
      <p className="muted ins-point" data-testid="new-mark-point">
        {point
          ? `Точка: ${metres(point[0])} вправо и ${metres(point[1])} вниз от угла плана. Щелчок по плану — другая точка.`
          : placing?.mode === "new"
            ? "Щёлкните по плану, где лежит улика, или впишите координаты ниже."
            : "Точка не выбрана."}
      </p>
      {placing?.mode !== "new" && (
        <div className="ins-actions">
          <button type="button" className="btn btn--line" onClick={startNewMark}>
            Выбрать точку на плане
          </button>
        </div>
      )}
      <MarkForm
        c={c}
        onDone={(id) => {
          usePlacing.getState().stop();
          inspect(id);
        }}
        onCancel={() => {
          usePlacing.getState().stop();
          useInspector.getState().close();
        }}
      />
    </div>
  );
}
