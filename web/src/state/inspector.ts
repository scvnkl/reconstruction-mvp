// Одна контекстная панель справа: показывает один предмет проверки. Выбор другого — заменяет содержимое.
// back — один шаг назад при углублении (основание → материал → фрагмент плана), а не история.
// Закрытие возвращает фокус клавиатуры туда, откуда панель открыли.
import { create } from "zustand";

export type InspectorItem =
  /** Объект дела: метка улики, предмет, человек, зона. */
  | { kind: "object"; id: string }
  /** Материал дела (или запись, у которой ищем материалы). */
  | { kind: "source"; id: string }
  /** Основание оценки в матрице: «H2:ид_предсказания», «H2:physics», «H2:review». */
  | { kind: "basis"; cell: string }
  /** Фрагмент плана с объектами; h и t — версия и момент для «Открыть в сцене», back — подпись возврата. */
  | { kind: "plan"; ids: string[]; zones: string[]; title: string; h?: string | null; t?: number | null; back?: string }
  /** Связь на схеме связей. */
  | { kind: "thread"; id: string }
  /** Новая метка улики своего дела: форма, точка — щелчком по плану (задание 22). */
  | { kind: "mark" }
  /** Сценарий событий с предметами: шаги, расчёт сервера, показ (задание 23). */
  | { kind: "scenario" };

interface InspectorStore {
  item: InspectorItem | null;
  back: InspectorItem | null;
  opener: HTMLElement | null;
  /** from — открыть «внутри» текущего: в панели появится «← назад» к нему. */
  open: (item: InspectorItem, opts?: { from?: InspectorItem | null }) => void;
  close: () => void;
  /** Закрыть без возврата фокуса (другое дело, переход в другой раздел программно). */
  clear: () => void;
}

const inside = (el: Element | null) => !!el?.closest?.("[data-inspector]");

export const useInspector = create<InspectorStore>((set, get) => ({
  item: null,
  back: null,
  opener: null,
  open: (item, opts) => {
    const active = typeof document !== "undefined" ? (document.activeElement as HTMLElement | null) : null;
    const opener = active && active !== document.body && !inside(active) ? active : get().opener;
    set({ item, back: opts?.from ?? null, opener });
  },
  close: () => {
    const { opener } = get();
    set({ item: null, back: null, opener: null });
    if (opener?.isConnected) opener.focus();
  },
  clear: () => set({ item: null, back: null, opener: null }),
}));

export const sameItem = (a: InspectorItem | null, b: InspectorItem | null) => JSON.stringify(a) === JSON.stringify(b);

if (typeof window !== "undefined") (window as unknown as { nitInspector: typeof useInspector }).nitInspector = useInspector;
