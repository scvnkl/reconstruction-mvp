// Правка мебели своего дела в контекстной панели (задание 23): сдвиг, поворот, «поставить на…», «вернуть как в скане».
// Каждое действие — запрос PATCH; можно ли так поставить, решает сервер (стены, соседи, опора, потолок). Отказ виден
// здесь с причиной, предмет остаётся на месте. Перетаскивание на плане и щелчок «Переставить на плане» пишут сюда же.
import { useCaseEdit, usePlacing } from "../state/edit";
import { usePrefs } from "../state/prefs.ts";
import { formatLength } from "../app/regions.ts";
import type { Case, Furniture, FurniturePatch } from "../types/generated";
import { moveFurniture, startFurnitureMove, supportsFor, useFurnitureEdit } from "../workspace/furniture";

/** Шаг сдвига кнопками, мм. */
const NUDGE = 100;

const centre = (f: Furniture): [number, number] => [Math.round((f.minMm[0] + f.maxMm[0]) / 2), Math.round((f.minMm[2] + f.maxMm[2]) / 2)];

export function FurnitureEdit({ c, f }: { c: Case; f: Furniture }) {
  const { reload } = useCaseEdit();
  const region = usePrefs((s) => s.region);
  const st = useFurnitureEdit();
  const mine = st.id === f.id;
  const moving = usePlacing((s) => s.placing?.mode === "furniture" && s.placing.id === f.id);
  const [cx, cz] = centre(f);
  const yaw = f.yawDeg ?? 0;
  const go = (patch: Partial<FurniturePatch>) => void moveFurniture(c, f.id, patch, reload);
  const turn = (d: number) => go({ yawDeg: (((yaw + d + 180) % 360) + 360) % 360 - 180 });
  const supports = supportsFor(c, f);
  const height = Math.round(f.minMm[1]);
  return (
    <section className="ins-block ins-edit fe" data-testid="furniture-edit" aria-busy={mine && st.busy}>
      <h4>Положение</h4>
      <p className="muted ins-point" data-testid="furniture-point">
        центр {formatLength(cx, region)} вправо и {formatLength(cz, region)} вниз от угла плана
        {yaw ? `, повёрнут на ${String(Math.round(yaw * 10) / 10).replace(".", ",")}°` : ""}
        {height > 0 ? `, низ на высоте ${formatLength(height, region)}` : ""}
      </p>
      <div className="fe-grid">
        <div className="fe-pad" role="group" aria-label={`Сдвинуть на ${NUDGE / 10} см`}>
          <button type="button" className="btn btn--line fe-up" onClick={() => go({ centerMm: [cx, cz - NUDGE] })} aria-label="Сдвинуть вверх по плану" data-testid="fe-up">↑</button>
          <button type="button" className="btn btn--line fe-left" onClick={() => go({ centerMm: [cx - NUDGE, cz] })} aria-label="Сдвинуть влево" data-testid="fe-left">←</button>
          <button type="button" className="btn btn--line fe-right" onClick={() => go({ centerMm: [cx + NUDGE, cz] })} aria-label="Сдвинуть вправо" data-testid="fe-right">→</button>
          <button type="button" className="btn btn--line fe-down" onClick={() => go({ centerMm: [cx, cz + NUDGE] })} aria-label="Сдвинуть вниз по плану" data-testid="fe-down">↓</button>
        </div>
        <div className="fe-turn" role="group" aria-label="Повернуть">
          <button type="button" className="btn btn--line" onClick={() => turn(15)} title="Против часовой стрелки на плане" data-testid="fe-ccw">↺ 15°</button>
          <button type="button" className="btn btn--line" onClick={() => turn(-15)} title="По часовой стрелке на плане" data-testid="fe-cw">↻ 15°</button>
          <button type="button" className="btn btn--line" onClick={() => turn(90)} data-testid="fe-90">↺ 90°</button>
        </div>
      </div>
      <p className="muted fe-hint">Сдвиг — на {NUDGE / 10} см. Выбранный предмет можно перетащить на плане мышью.</p>
      <label className="edit-field">
        <span>Поставить</span>
        <select
          value=""
          onChange={(e) => e.target.value && go({ onId: e.target.value })}
          data-testid="fe-on"
        >
          <option value="">выберите опору…</option>
          {supports.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
        </select>
      </label>
      <div className="ins-actions">
        <button type="button" className="btn btn--line" aria-pressed={moving} onClick={() => startFurnitureMove(f.id, f.label)} data-testid="fe-place">
          Переставить на плане
        </button>
        {f.scanPose && (
          <button type="button" className="btn btn--quiet" onClick={() => go({ reset: true })} data-testid="fe-reset">
            Вернуть как в скане
          </button>
        )}
      </div>
      {mine && st.busy && <p className="muted" role="status">Проверяю…</p>}
      {mine && st.error && (
        <p className="edit-error" role="alert" data-testid="fe-error">
          Нельзя: {st.error}
        </p>
      )}
      {mine && !st.error && st.notes.length > 0 && (
        <ul className="fe-notes" data-testid="fe-notes">
          {st.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}
    </section>
  );
}
