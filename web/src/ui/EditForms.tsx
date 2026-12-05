// Формы правки своего дела (задание 22): метка улики, материал, удаление с подтверждением.
// Числа (миллиметры точки, высота) только переводятся из метров и сантиметров; проверяет их сервер,
// а здесь — заранее, чтобы подсказать до отправки. Показательные дела этих форм не показывают.
import { useEffect, useState } from "react";
import { api } from "../api/client";
import { floorPolygon } from "../scene/footprint.ts";
import { useCaseEdit, usePlacing } from "../state/edit";
import type { Case, CaseObject, Source } from "../types/generated";
import { SOURCE_TYPE } from "./labels";
import { insideFloor } from "./materials";

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** «1,25» и «1.25» — одно и то же число; пустая строка или текст — null. */
const parseNum = (s: string): number | null => {
  const v = Number(s.trim().replace(",", "."));
  return s.trim() !== "" && Number.isFinite(v) ? v : null;
};
const fmt = (v: number, digits: number) => String(Number(v.toFixed(digits))).replace(".", ",");

// --- метка улики ----------------------------------------------------------------------------------------

/**
 * Новая метка (mark не задан) или правка метки. Точка новой метки — щелчком по плану (usePlacing.point)
 * или вписанными координатами; правка координат двигает черновую метку на плане.
 */
export function MarkForm({ c, mark, onDone, onCancel }: { c: Case; mark?: CaseObject; onDone: (id: string) => void; onCancel: () => void }) {
  const { reload } = useCaseEdit();
  const picked = usePlacing((s) => s.point);
  const [label, setLabel] = useState(mark?.label ?? "");
  const [x, setX] = useState(mark?.pointMm ? fmt(mark.pointMm[0] / 1000, 2) : "");
  const [z, setZ] = useState(mark?.pointMm ? fmt(mark.pointMm[2] / 1000, 2) : "");
  const [h, setH] = useState(mark?.pointMm ? fmt(mark.pointMm[1] / 10, 0) : "0");
  const [ids, setIds] = useState<string[]>(mark?.sourceIds ?? []);
  const [note, setNote] = useState(mark?.note ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // щелчок по плану — в поля координат
  useEffect(() => {
    if (!picked) return;
    setX(fmt(picked[0] / 1000, 2));
    setZ(fmt(picked[1] / 1000, 2));
  }, [picked]);

  const typed = (nx: string, nz: string) => {
    const xm = parseNum(nx);
    const zm = parseNum(nz);
    if (!mark && xm !== null && zm !== null) usePlacing.getState().setPoint([Math.round(xm * 1000), Math.round(zm * 1000)]);
  };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const xm = parseNum(x);
    const zm = parseNum(z);
    const hc = parseNum(h);
    if (!label.trim()) return setError("Впишите, что это за улика.");
    if (xm === null || zm === null) return setError(mark ? "Координаты точки — числа в метрах." : "Щёлкните по плану, где лежит улика, или впишите координаты в метрах.");
    if (hc === null) return setError("Высота над полом — число в сантиметрах.");
    const point: [number, number, number] = [Math.round(xm * 1000), Math.round(hc * 10), Math.round(zm * 1000)];
    if (!insideFloor(floorPolygon(c), point[0], point[2])) return setError("Точка вне комнаты: она должна быть внутри контура пола.");
    if (point[1] < 0 || point[1] > c.roomMm.height) return setError(`Высота — от 0 до ${fmt(c.roomMm.height / 10, 0)} см (потолок).`);
    setBusy(true);
    setError(null);
    try {
      const saved = mark
        ? await api.patchMark(c.id, mark.id, { label: label.trim(), pointMm: point, sourceIds: ids, note: note.trim() })
        : await api.createMark(c.id, { label: label.trim(), pointMm: point, sourceIds: ids, note: note.trim() || null });
      await reload();
      onDone(saved.id);
    } catch (err) {
      setError(errText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="edit-form" onSubmit={submit} data-testid="mark-form" noValidate>
      <label className="edit-field">
        <span>Что это</span>
        <input type="text" value={label} maxLength={120} onChange={(e) => setLabel(e.target.value)} placeholder="нож, гильза, след обуви" required data-testid="mark-label" />
      </label>
      <fieldset className="edit-point">
        <legend>Где: от угла плана, метры</legend>
        <label className="edit-field edit-field--num">
          <span>вправо</span>
          <input type="text" inputMode="decimal" value={x} onChange={(e) => (setX(e.target.value), typed(e.target.value, z))} placeholder="—" data-testid="mark-x" />
        </label>
        <label className="edit-field edit-field--num">
          <span>вниз</span>
          <input type="text" inputMode="decimal" value={z} onChange={(e) => (setZ(e.target.value), typed(x, e.target.value))} placeholder="—" data-testid="mark-z" />
        </label>
        <label className="edit-field edit-field--num">
          <span>над полом, см</span>
          <input type="text" inputMode="decimal" value={h} onChange={(e) => setH(e.target.value)} data-testid="mark-h" />
        </label>
      </fieldset>
      <fieldset className="edit-sources">
        <legend>На каких материалах видна</legend>
        {c.sources.length === 0 ? (
          <p className="muted">Материалов пока нет: загрузите их в разделе «Материалы дела», потом свяжите с меткой.</p>
        ) : (
          <ul>
            {c.sources.map((s) => (
              <li key={s.id}>
                <label>
                  <input
                    type="checkbox"
                    checked={ids.includes(s.id)}
                    onChange={(e) => setIds((all) => (e.target.checked ? [...all, s.id] : all.filter((y) => y !== s.id)))}
                    data-testid={`mark-src-${s.id}`}
                  />
                  <span>{s.label}</span>
                  <small className="muted">{SOURCE_TYPE[s.type] ?? s.type}</small>
                </label>
              </li>
            ))}
          </ul>
        )}
      </fieldset>
      <label className="edit-field">
        <span>Заметка</span>
        <textarea value={note} maxLength={500} rows={2} onChange={(e) => setNote(e.target.value)} placeholder="в каком состоянии, что рядом" data-testid="mark-note" />
      </label>
      {error && (
        <p className="edit-error" role="alert" data-testid="mark-error">
          {error}
        </p>
      )}
      <div className="edit-actions">
        <button type="submit" className="btn btn--accent" disabled={busy} data-testid="mark-save">
          {busy ? "Сохраняю…" : mark ? "Сохранить метку" : "Поставить метку"}
        </button>
        <button type="button" className="btn btn--quiet" onClick={onCancel} disabled={busy}>
          Отмена
        </button>
      </div>
    </form>
  );
}

// --- материал ------------------------------------------------------------------------------------------------

const TYPES = Object.entries(SOURCE_TYPE) as [Source["type"], string][];

export function SourceForm({ c, s, onDone }: { c: Case; s: Source; onDone: () => void }) {
  const { reload } = useCaseEdit();
  const [label, setLabel] = useState(s.label);
  const [type, setType] = useState<Source["type"]>(s.type);
  const [caveat, setCaveat] = useState(s.caveat ?? "");
  const [weight, setWeight] = useState(fmt(s.reliabilityWeight, 2));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const w = parseNum(weight);
    if (!label.trim()) return setError("Подпись не может быть пустой.");
    if (w === null || w <= 0 || w > 1) return setError("Надёжность — число больше 0 и не больше 1.");
    setBusy(true);
    setError(null);
    try {
      await api.patchSource(c.id, s.id, { label: label.trim(), type, caveat: caveat.trim(), reliabilityWeight: w });
      await reload();
      onDone();
    } catch (err) {
      setError(errText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="edit-form" onSubmit={submit} data-testid="source-form" noValidate>
      <label className="edit-field">
        <span>Подпись</span>
        <input type="text" value={label} maxLength={200} onChange={(e) => setLabel(e.target.value)} data-testid="source-label" />
      </label>
      <div className="edit-row">
        <label className="edit-field">
          <span>Вид</span>
          <select value={type} onChange={(e) => setType(e.target.value as Source["type"])} data-testid="source-kind">
            {TYPES.map(([v, text]) => (
              <option key={v} value={v}>
                {text}
              </option>
            ))}
          </select>
        </label>
        <label className="edit-field edit-field--num">
          <span>Надёжность, 0–1</span>
          <input type="text" inputMode="decimal" value={weight} onChange={(e) => setWeight(e.target.value)} data-testid="source-weight" />
        </label>
      </div>
      <label className="edit-field">
        <span>Оговорка</span>
        <textarea value={caveat} maxLength={500} rows={2} onChange={(e) => setCaveat(e.target.value)} placeholder="снято со вспышкой, часть кадра засвечена" data-testid="source-caveat" />
      </label>
      {error && (
        <p className="edit-error" role="alert">
          {error}
        </p>
      )}
      <div className="edit-actions">
        <button type="submit" className="btn btn--accent" disabled={busy} data-testid="source-save">
          {busy ? "Сохраняю…" : "Сохранить"}
        </button>
        <button type="button" className="btn btn--quiet" onClick={onDone} disabled={busy}>
          Отмена
        </button>
      </div>
    </form>
  );
}

// --- удаление -------------------------------------------------------------------------------------------------

/** Удалить с подтверждением: первый щелчок спрашивает, второй удаляет. Отказ сервера (409) — его словами. */
export function ConfirmDelete({ what, run, testid }: { what: string; run: () => Promise<void>; testid: string }) {
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!ask)
    return (
      <>
        <button type="button" className="btn btn--quiet btn--danger" onClick={() => (setAsk(true), setError(null))} data-testid={testid}>
          Удалить {what}
        </button>
        {error && (
          <p className="edit-error" role="alert" data-testid={`${testid}-error`}>
            {error}
          </p>
        )}
      </>
    );
  return (
    <div className="edit-confirm" role="group" aria-label={`Удалить ${what}?`}>
      <span>Удалить {what}? Это нельзя отменить.</span>
      <button
        type="button"
        className="btn btn--danger"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            await run();
          } catch (e) {
            setError(errText(e));
            setAsk(false);
          } finally {
            setBusy(false);
          }
        }}
        data-testid={`${testid}-yes`}
      >
        {busy ? "Удаляю…" : "Удалить"}
      </button>
      <button type="button" className="btn btn--quiet" onClick={() => setAsk(false)} disabled={busy}>
        Не удалять
      </button>
    </div>
  );
}
