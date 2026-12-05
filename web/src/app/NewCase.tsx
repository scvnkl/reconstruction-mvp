// Новое дело из скана помещения (задание 21): название, файл .nitscan из «Нить.Скан» — и сервер строит комнату.
// Размеры, мебель и цвета считает код по скану, модель тут не участвует. Показательные дела не меняются.
import { useRef, useState } from "react";
import { api } from "../api/client";
import type { ScanImportResponse } from "../types/generated";
import { plural } from "./ru";

export function NewCase({ onCreated, onOpen }: { onCreated: (r: ScanImportResponse) => Promise<void>; onOpen: (id: string) => void }) {
  const [title, setTitle] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<ScanImportResponse | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file || !title.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api.importScan(title.trim(), file);
      await onCreated(r);
      setDone(r);
      setTitle("");
      setFile(null);
      if (input.current) input.current.value = "";
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="newcase" aria-labelledby="newcase-title" data-testid="new-case">
      <h2 id="newcase-title" className="newcase-title">Новое дело из скана</h2>
      <p className="newcase-hint">
        Снимите помещение в «Нить.Скан» на iPad или iPhone с лидаром и загрузите файл <span className="code">.nitscan</span>. Сервер
        построит комнату: размеры, мебель и её цвета берутся из скана.
      </p>
      <form className="newcase-form" onSubmit={submit}>
        <label className="newcase-field">
          <span className="label">Название дела</span>
          <input type="text" value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} placeholder="Квартира на Первомайской, 12" data-testid="new-case-title" />
        </label>
        <label className="newcase-field">
          <span className="label">Файл скана</span>
          <input ref={input} type="file" accept=".nitscan,.zip,.json" onChange={(e) => setFile(e.target.files?.[0] ?? null)} data-testid="new-case-file" />
        </label>
        <button type="submit" className="btn" disabled={!file || !title.trim() || busy} data-testid="new-case-submit">
          {busy ? "Строю комнату…" : "Создать дело"}
        </button>
      </form>
      {error && (
        <p className="newcase-error" role="alert">
          Дело не создано: {error}
        </p>
      )}
      {done && (
        <div className="newcase-done" role="status" data-testid="new-case-done">
          <p>
            Дело «{done.case.title}» создано. Из скана: {plural(done.report.walls, ["стена", "стены", "стен"])},{" "}
            {plural(done.report.furniture, ["предмет обстановки", "предмета обстановки", "предметов обстановки"])}
            {done.report.colored > 0 && <>, цвет определён у {done.report.colored}</>}.
          </p>
          {done.report.check.length > 0 && (
            <>
              <p className="label">Проверьте в деле</p>
              <ul>
                {done.report.check.map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
            </>
          )}
          <button type="button" className="btn" onClick={() => onOpen(done.case.id)} data-testid="new-case-open">
            Открыть дело
          </button>
        </div>
      )}
    </section>
  );
}
