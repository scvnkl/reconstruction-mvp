// Загрузка материалов в своё дело (задание 22): перетащить файлы или выбрать их. Файлы уходят по одному;
// тип, отпечаток SHA-256 и дату съёмки определяет сервер. Ошибка одного файла не останавливает остальные.
import { useRef, useState } from "react";
import { api } from "../api/client";
import { useCaseEdit } from "../state/edit";
import { ACCEPT, fmtBytes } from "../ui/materials";
import { SOURCE_TYPE } from "../ui/labels";

interface Row {
  key: string;
  name: string;
  size: number;
  status: "wait" | "busy" | "done" | "error";
  text?: string;
}

export function UploadZone({ caseId }: { caseId: string }) {
  const { reload } = useCaseEdit();
  const [rows, setRows] = useState<Row[]>([]);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const busy = rows.some((r) => r.status === "wait" || r.status === "busy");

  const update = (key: string, patch: Partial<Row>) => setRows((all) => all.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  async function send(files: File[]) {
    if (!files.length) return;
    const fresh = files.map((f, i) => ({ key: `${Date.now()}-${i}-${f.name}`, name: f.name, size: f.size, status: "wait" as const }));
    // прошлые итоги остаются, пока не начата новая загрузка; ошибки — до следующей
    setRows((all) => [...all.filter((r) => r.status === "busy" || r.status === "wait"), ...fresh]);
    for (const [i, f] of files.entries()) {
      const key = fresh[i].key;
      update(key, { status: "busy" });
      try {
        const s = await api.uploadSource(caseId, f);
        update(key, { status: "done", text: `добавлен: «${s.label}», ${SOURCE_TYPE[s.type] ?? s.type}` });
        await reload();
      } catch (e) {
        update(key, { status: "error", text: e instanceof Error ? e.message : String(e) });
      }
    }
  }

  return (
    <div className="upload" data-testid="upload">
      <div
        className="upload-zone"
        data-over={over || undefined}
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes("Files")) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = "copy";
          setOver(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          void send([...e.dataTransfer.files]);
        }}
      >
        <p className="upload-lead">
          Перетащите сюда фото, видео и документы или{" "}
          <button type="button" className="btn btn--line" onClick={() => input.current?.click()} data-testid="upload-pick">
            выберите файлы
          </button>
        </p>
        <p className="upload-hint muted">
          Оригинал хранится как есть, рядом — его отпечаток SHA-256: по нему видно, что файл не меняли. Дату съёмки сервер берёт из
          самого файла (EXIF фото, заголовок видео).
        </p>
        <input
          ref={input}
          type="file"
          multiple
          accept={ACCEPT}
          hidden
          onChange={(e) => {
            const files = [...(e.target.files ?? [])];
            e.target.value = "";
            void send(files);
          }}
          data-testid="upload-input"
        />
      </div>
      {rows.length > 0 && (
        <ul className="upload-list" aria-live="polite" aria-busy={busy}>
          {rows.map((r) => (
            <li key={r.key} data-status={r.status} data-testid="upload-row">
              <span className="upload-name">{r.name}</span>
              <span className="upload-size num">{fmtBytes(r.size)}</span>
              <span className="upload-state" role={r.status === "error" ? "alert" : undefined}>
                {r.status === "wait" && "в очереди"}
                {r.status === "busy" && "загружается…"}
                {(r.status === "done" || r.status === "error") && (r.status === "error" ? `не добавлен: ${r.text}` : r.text)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
