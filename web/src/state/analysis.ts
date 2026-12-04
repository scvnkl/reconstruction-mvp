// Результаты проверки версий дела: матрица (ACH), физика событий и сверка с уликами. Их читают матрица и
// контекстная панель («основание оценки»), поэтому они лежат здесь, а не в состоянии таблицы.
// Ответы ИИ на «права ли версия» тоже здесь: закрыли панель или ушли в сцену — ответ не пропал.
import { create } from "zustand";
import { api } from "../api/client";
import type { AchMatrix, PhysicsReport, VersionReview } from "../types/generated";

export type Asked = VersionReview | "busy" | Error;

interface AnalysisStore {
  caseId: string | null;
  ach: AchMatrix | null;
  phys: PhysicsReport | null;
  reviews: VersionReview[] | null;
  asked: Record<string, Asked>;
  error: string | null;
  /** Пересчитать по делу (после смены версий); без версий — пусто. */
  load: (caseId: string, hasVersions: boolean) => void;
  setAsked: (h: string, v: Asked) => void;
  reset: () => void;
}

let ticket = 0;

export const useAnalysis = create<AnalysisStore>((set, get) => ({
  caseId: null,
  ach: null,
  phys: null,
  reviews: null,
  asked: {},
  error: null,
  load: (caseId, hasVersions) => {
    const my = ++ticket;
    const same = get().caseId === caseId;
    set({ caseId, asked: {}, error: null, ...(same ? {} : { ach: null, phys: null, reviews: null }) });
    if (!hasVersions) return set({ ach: null, phys: null, reviews: null });
    const mine = () => my === ticket;
    api.ach(caseId).then(
      (ach) => mine() && set({ ach }),
      (e: unknown) => mine() && set({ error: e instanceof Error ? e.message : String(e) }),
    );
    // физика и сверка — отдельные расчёты сервера: без них матрица работает как раньше
    api.physics(caseId).then((phys) => mine() && set({ phys }), () => mine() && set({ phys: null }));
    api.reviews(caseId).then((reviews) => mine() && set({ reviews }), () => mine() && set({ reviews: null }));
  },
  setAsked: (h, v) => set((s) => ({ asked: { ...s.asked, [h]: v } })),
  reset: () => {
    ticket++;
    set({ caseId: null, ach: null, phys: null, reviews: null, asked: {}, error: null });
  },
}));
