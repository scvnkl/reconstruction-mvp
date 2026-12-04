// Панель эксперта: слева числа алгоритма (кровь или химия), справа толкование ИИ со статусами и чипами материалов.
// Толкование идёт потоком в той же ленте, что у детектива: текст печатается, пока модель пишет, с пометкой
// «черновик» до решения стража; потом лента сменяется принятыми выводами со ссылками на материалы.
// Без модели правая колонка честно говорит «ручной режим», а числа слева остаются.
import { useEffect, useState } from "react";
import { api } from "../api/client";
import { expertAnswer, expertText } from "../api/readable.ts";
import { sourcesFor } from "../scene/sources";
import { useScene } from "../state/scene";
import type { BpaResult, Case, ChemMatch, DripResult, ExpertResponse, PresumptiveResult } from "../types/generated";
import { FINDING, num, PRESUMPTIVE, TEST, VERDICT, type FindingStatus } from "../ui/labels";
import { SourceChips } from "../ui/SourceChip";
import { Status } from "../ui/Status";
import { type Outcome, Teletype, useLive } from "../ui/Teletype";

type Target = { kind: "pattern" | "sample"; id: string };

export function ExpertPanel({ c }: { c: Case }) {
  const targets: Target[] = [
    ...c.patterns.map((p) => ({ kind: "pattern" as const, id: p.id })),
    ...c.samples.map((s) => ({ kind: "sample" as const, id: s.id })),
  ];
  const selectedId = useScene((s) => s.selectedId);
  const [target, setTarget] = useState<Target | null>(targets[0] ?? null);
  const [results, setResults] = useState<Record<string, ExpertResponse>>({});
  const [busy, setBusy] = useState(false);
  // лента толкования: чей запуск сейчас на виду (узор или проба); после итога — принятые выводы
  const live = useLive();
  const [tapeFor, setTapeFor] = useState<string | null>(null);
  const { cancel } = live;
  useEffect(() => {
    setTapeFor(null);
    return cancel;
  }, [c.id, cancel]);
  const setBpa = useScene((s) => s.setBpa);
  const setDrip = useScene((s) => s.setDrip);

  // Выбрали узор или образец на доске или сцене — панель переключается на него.
  useEffect(() => {
    const id = selectedId?.startsWith("res__") ? selectedId.slice(5) : selectedId;
    const hit = targets.find((x) => x.id === id);
    if (hit) setTarget(hit);
  }, [selectedId]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!target) return <p className="muted">В деле нет узоров брызг и образцов.</p>;
  const r = results[target.id];

  async function run(t: Target) {
    setBusy(true);
    setTapeFor(t.id);
    const ran = await live.run((onEvent, signal) =>
      t.kind === "pattern" ? api.runBpaLive(c.id, { patternId: t.id }, onEvent, signal) : api.runChemLive(c.id, { sampleId: t.id }, onEvent, signal),
    );
    setBusy(false);
    if (!ran.ok) return; // отменён или не ответил: лента говорит, что случилось, и предлагает повтор
    const res = ran.value;
    live.finish(outcomeOf(res), expertAnswer(res));
    setResults((all) => ({ ...all, [t.id]: res }));
    if (t.kind === "pattern") {
      const kind = c.patterns.find((p) => p.id === t.id)?.kind;
      if (kind === "impact") setBpa(res.computed as unknown as BpaResult);
      else setDrip(res.computed as unknown as DripResult);
    }
  }
  const tapeOpen = tapeFor === target.id;
  const who = target.kind === "pattern" ? "Эксперт по крови" : "Химик";

  return (
    <div className="xp" data-testid="expert-panel">
      <div className="panel-bar">
        <label className="field field--inline">
          <span>Что считаем</span>
          <select
            value={`${target.kind}:${target.id}`}
            onChange={(e) => {
              const [kind, id] = e.target.value.split(":");
              setTarget({ kind: kind as Target["kind"], id });
            }}
            data-testid="expert-target"
          >
            {c.patterns.length > 0 && (
              <optgroup label="Кровь">
                {c.patterns.map((p) => (
                  <option key={p.id} value={`pattern:${p.id}`}>
                    {p.label}
                  </option>
                ))}
              </optgroup>
            )}
            {c.samples.length > 0 && (
              <optgroup label="Химия">
                {c.samples.map((s) => (
                  <option key={s.id} value={`sample:${s.id}`}>
                    {s.label}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </label>
        <button type="button" className="btn btn--primary" onClick={() => run(target)} disabled={busy} aria-busy={busy} data-testid="expert-run">
          {busy ? "Считаю…" : r ? "Пересчитать" : "Посчитать"}
        </button>
        <span className="muted">Материалы:</span>
        <SourceChips c={c} ids={sourcesFor(c, target.id).map((s) => s.id)} />
      </div>
      {!r && !tapeOpen ? (
        <p className="panel-empty">Нажмите «Посчитать»: числа считает алгоритм, модель только объясняет их.</p>
      ) : (
        <div className="xp-cols">
          <section className="xp-col" aria-labelledby="xp-algo">
            <h3 id="xp-algo" className="xp-title">
              Алгоритм <Status tone="info" text="вычислено" />
            </h3>
            {r ? (
              r.expert === "chem" ? <ChemNumbers computed={r.computed} /> : <BpaNumbers computed={r.computed} />
            ) : (
              <p className="muted">Числа алгоритма придут вместе с ответом сервера.</p>
            )}
          </section>
          <section className="xp-col xp-col--ai" aria-labelledby="xp-ai">
            <h3 id="xp-ai" className="xp-title">
              Толкование ИИ
            </h3>
            {tapeOpen && (
              <Teletype
                tape={live.tape}
                who={who}
                read={expertText}
                onRetry={() => run(target)}
                onSettled={() => live.tape.status === "done" && setTapeFor(null)}
              />
            )}
            {r && !tapeOpen && <LlmState r={r} />}
            {r && !tapeOpen && r.findings.length > 0 && (
              <ul className="findings" data-testid="findings">
                {r.findings.map((f, i) => (
                  <li key={i}>
                    <Status {...FINDING[f.status as FindingStatus]} />
                    <span>{f.text}</span>
                    <SourceChips c={c} ids={f.citations} empty="без ссылок" />
                  </li>
                ))}
              </ul>
            )}
            {r && !tapeOpen && r.limitations.length > 0 && (
              <>
                <h4 className="label">Чего это не доказывает</h4>
                <ul className="xp-limits">
                  {r.limitations.map((x) => (
                    <li key={x}>{x}</li>
                  ))}
                </ul>
              </>
            )}
          </section>
        </div>
      )}
    </div>
  );
}

/** Итог толкования словами ленты: что решил страж или почему модели нет. */
function outcomeOf(r: ExpertResponse): Outcome {
  if (r.llmStatus === "ok") return { tone: "ok", text: r.guard?.retried ? "страж принял ответ после исправления" : "страж принял ответ" };
  if (r.llmStatus === "off") return { tone: "manual", text: "ИИ выключен — только числа алгоритма" };
  if (r.llmStatus === "unavailable") return { tone: "manual", text: "модель недоступна — только числа алгоритма" };
  return { tone: "bad", text: "страж не принял ответ — только числа алгоритма" };
}

function LlmState({ r }: { r: ExpertResponse }) {
  if (r.llmStatus === "ok")
    return (
      <p className="xp-llm" data-testid="llm-state" data-state="ok">
        Модель {r.llm?.model}, промпт {r.llm?.promptVersion}
        {r.llm?.cached ? ", из кэша" : ""}. Страж: {r.guard?.passed ? "принято" : "отклонено"}
        {r.guard?.retried ? " после повтора" : ""}.
      </p>
    );
  const text =
    r.llmStatus === "off"
      ? "ИИ выключен — ручной режим. Числа слева посчитаны алгоритмом и от модели не зависят."
      : r.llmStatus === "unavailable"
        ? "Модель недоступна — ручной режим. Числа слева посчитаны алгоритмом и от модели не зависят."
        : "Страж не принял ответ модели — показаны только числа алгоритма.";
  return (
    <p className="xp-llm xp-llm--manual" data-testid="llm-state" data-state={r.llmStatus}>
      {text}
      {r.guard?.errors.length ? <span className="muted"> Причина: {r.guard.errors.slice(0, 2).join("; ")}</span> : null}
    </p>
  );
}

function BpaNumbers({ computed }: { computed: Record<string, unknown> }) {
  if ("angles" in computed) {
    const b = computed as unknown as BpaResult;
    return (
      <>
        <dl className="xp-facts">
          <div>
            <dt>Область источника (медиана)</dt>
            <dd className="num">
              X {num(b.medianMm[0])} · Z {num(b.medianMm[2])} мм
            </dd>
          </div>
          <div>
            <dt>Высота, 5–95 %</dt>
            <dd className="num">
              {num(b.heightRangeMm[0])}–{num(b.heightRangeMm[1])} мм
            </dd>
          </div>
          <div>
            <dt>Пятен · выборок</dt>
            <dd className="num">
              {b.stainIds.length} · {num(b.samples)}
            </dd>
          </div>
          <div>
            <dt>Обусловленность · СКО</dt>
            <dd className="num">
              {num(b.conditionNumber, 1)} · {num(b.rmsLineDistanceMm, 1)} мм
            </dd>
          </div>
        </dl>
        <table className="data-table" data-testid="angles">
          <caption>Углы соударения пятен</caption>
          <thead>
            <tr>
              <th scope="col">Пятно</th>
              <th scope="col">α, °</th>
              <th scope="col">Диапазон α, °</th>
              <th scope="col">До линии, мм</th>
            </tr>
          </thead>
          <tbody>
            {b.angles.map((a) => (
              <tr key={a.stainId}>
                <th scope="row" className="mono">
                  {a.stainId}
                </th>
                <td className="num">{num(a.alphaDeg, 1)}</td>
                <td className="num">
                  {num(a.alphaRangeDeg[0], 1)}–{num(a.alphaRangeDeg[1], 1)}
                </td>
                <td className="num">{num(a.lineDistanceMm, 1)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {b.warnings.map((w) => (
          <p key={w} className="xp-warn">
            {w}
          </p>
        ))}
      </>
    );
  }
  const d = computed as unknown as DripResult;
  return (
    <dl className="xp-facts">
      <div>
        <dt>Направление следа</dt>
        <dd className="num">{num(d.angleDegFromX)}° от оси X</dd>
      </div>
      <div>
        <dt>Согласованность R</dt>
        <dd className="num">{num(d.resultantLength, 2)}</dd>
      </div>
      <div>
        <dt>Капель</dt>
        <dd className="num">{d.stainIds.length}</dd>
      </div>
    </dl>
  );
}

function ChemNumbers({ computed }: { computed: Record<string, unknown> }) {
  const match = computed.match as ChemMatch | null;
  const presumptive = (computed.presumptive ?? []) as PresumptiveResult[];
  return (
    <>
      {match && match.hits.length > 0 && (
        <table className="data-table" data-testid="spectra">
          <caption>Спектр: три ближайших вещества из библиотеки</caption>
          <thead>
            <tr>
              <th scope="col">Вещество</th>
              <th scope="col">Сходство</th>
              <th scope="col">Вывод</th>
            </tr>
          </thead>
          <tbody>
            {match.hits.slice(0, 3).map((h) => (
              <tr key={h.substanceId}>
                <th scope="row">{h.name}</th>
                <td className="num">{num(h.score, 3)}</td>
                <td>{VERDICT[h.verdict]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {match?.libraryNote && <p className="xp-warn">{match.libraryNote}</p>}
      {presumptive.map((p) => (
        <div key={p.test} className="xp-test">
          <p>
            <b>Проба {TEST[p.test] ?? p.test}:</b> {PRESUMPTIVE[p.result]}. {p.meaning}
          </p>
          {p.falsePositives.length > 0 && <p className="muted">Ложноположительно бывает от: {p.falsePositives.join(", ")}.</p>}
          {p.confirmWith.length > 0 && <p className="muted">Подтвердить: {p.confirmWith.join(", ")}.</p>}
        </div>
      ))}
      {!match?.hits.length && !presumptive.length && <p className="muted">Проверенных лабораторных записей по образцу нет.</p>}
    </>
  );
}
