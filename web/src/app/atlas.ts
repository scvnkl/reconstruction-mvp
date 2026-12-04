// «Атлас улик» на стартовом экране — не украшение, а вход в дело: каждый этюд собран из данных выбранного дела,
// и выбор в нём открывает дело в нужном месте.
//   Доска     — три материала, на которых сходится больше всего нитей: открыть дело с этим материалом на доске и в сцене;
//   Перемотка — кадры наблюдений вокруг самого длинного «пропуска», где никто ничего не видел: поставить плеер на момент;
//   Спектр    — пробы дела: открыть химика по пробе (пробы нет — что проверить дальше).
// Всё считается из дела, ничего не выдумано; подписи — короткие, полные — в описи дела.
import type { CaseView } from "../types/generated";
import { labelOf } from "../scene/caseGeometry.ts";
import { clockAt } from "../scene/units.ts";
import { anchors, segments } from "../timeline/certainty.ts";
import type { Etude, EtudeOption } from "./etudes.ts";

/** Куда ведёт вход: шкала времени (раздел «Место происшествия»), экспертиза (раздел «Материалы дела»), «Что проверить» (раздел «Версии»). */
export type AtlasTab = "timeline" | "expert" | "next";

export type AtlasGo =
  | { kind: "select"; id: string; tab?: AtlasTab }
  | { kind: "time"; t: number; objectId?: string }
  | { kind: "tab"; tab: AtlasTab };

const short = (s: string, n = 28) => {
  const first = s.split(",")[0].trim();
  return first.length > n ? first.slice(0, n - 1) + "…" : first;
};
const minutes = (s: number) => `${Math.round(s / 60)} мин`;
const opt = (code: string, label: string, noteLabel: string, note: string, go: AtlasGo): EtudeOption => ({ code, label, noteLabel, note, go });

/** Доска: где сходится больше нитей (нити дела и решения эксперта), при равенстве — улики раньше людей. */
function boardEtude(v: CaseView): Etude {
  const c = v.case;
  const threads = [...c.board.threads, ...v.state.threads.filter((t) => t.status !== "rejected")];
  const count = new Map<string, number>();
  for (const t of threads) for (const id of [t.from, t.to]) count.set(id, (count.get(id) ?? 0) + 1);
  const evidence = [...c.patterns.map((p) => p.id), ...c.objects.filter((o) => o.kind === "item").map((o) => o.id), ...c.samples.map((s) => s.id)];
  const rank = (id: string) => (count.get(id) ?? 0) * 10 + (evidence.includes(id) ? 5 - Math.min(4, evidence.indexOf(id) / 3) : 0);
  const pool = [...new Set([...count.keys(), ...evidence])].sort((a, b) => rank(b) - rank(a)).slice(0, 3);
  const options = pool.map((id, i) => {
    const n = count.get(id) ?? 0;
    const note = threads.find((t) => (t.from === id || t.to === id) && t.note)?.note;
    return opt(
      `${"АБВ"[i]}${String(i + 1).padStart(2, "0")}`,
      short(labelOf(c, id)),
      n ? `Нитей: ${n}` : "Нитей пока нет",
      note ?? `${labelOf(c, id)}. Нитей к нему ещё никто не протянул — откройте доску и свяжите с другими материалами.`,
      { kind: "select", id },
    );
  });
  return {
    scene: "board", tab: "Доска", plate: "Доска связей", code: `Дело ${c.id} / доска`,
    label: "На доске", count: `${options.length} материала`, title: "Красная нить",
    description: "Материалы, на которых сходится больше всего нитей. Выберите — дело откроется с этим материалом на доске и в сцене.",
    gesture: "Потяните карточку за край и отпустите. Выбор откроет её в деле.",
    options, legends: options.map((o) => `[ ${o.code} ]`),
  };
}

/** Перемотка: самый длинный отрезок без надёжного наблюдения (никто не видел или видели не всё), кадры по краям. */
function filmEtude(v: CaseView): Etude {
  const c = v.case;
  const list = anchors(c).sort((a, b) => a.t - b.t);
  const gaps = segments(c).filter((s) => s.status !== "known" && list.some((a) => a.t <= s.from) && list.some((a) => a.t >= s.to));
  const gap = gaps.sort((a, b) => b.to - b.from - (a.to - a.from))[0] ?? null;
  const before = gap ? list.filter((a) => a.t <= gap.from).slice(-2) : list.slice(0, 2);
  const after = gap ? list.filter((a) => a.t >= gap.to).slice(0, 1) : list.slice(2, 3);
  const frame = (a: (typeof list)[number]) =>
    opt(clockAt(c.startClock, a.t), short(a.label, 30), a.reliable ? "Кадр" : "Со слов", `${a.label}. ${a.reliable ? "Наблюдение подтверждено источником." : "Источник ненадёжен: проверьте его на доске."}`, { kind: "time", t: a.t, objectId: a.objectId });
  const hole = gap
    ? opt("––", "Пропуск", "В описи",
        `С ${clockAt(c.startClock, gap.from)} до ${clockAt(c.startClock, gap.to)} (${minutes(gap.to - gap.from)}) ` +
          (gap.status === "unknown" ? "никто ничего не видел." : `известно не всё: ${gap.why}.`) +
          " Здесь версии и расходятся: плеер покажет, что каждая предполагает в этот момент.",
        { kind: "time", t: (gap.from + gap.to) / 2 })
    : opt("––", "Пропусков нет", "В описи", "Каждый отрезок вечера кто-то видел.", { kind: "tab", tab: "timeline" });
  const frames = [...before.map(frame), hole, ...after.map(frame)];
  while (frames.length < 4) frames.push(opt("··", "Кадра нет", "В описи", "Наблюдений больше нет.", { kind: "tab", tab: "timeline" }));
  return {
    scene: "film", tab: "Перемотка", plate: "Контактный лист", code: `Дело ${c.id} / шкала времени`,
    label: "На плёнке", count: gap ? `пропуск ${minutes(gap.to - gap.from)}` : "без пропусков", title: "Между кадрами",
    description: "Кадры наблюдений по краям самого длинного пропуска. Выберите кадр — дело откроется, плеер встанет на этот момент.",
    gesture: "Потяните плёнку влево или вправо. Выбор поставит плеер на этот момент.",
    options: frames.slice(0, 4),
  };
}

/** Спектр: пробы дела для химика. */
function scopeEtude(v: CaseView): Etude {
  const c = v.case;
  const options = c.samples.slice(0, 3).map((s, i) =>
    opt(["I", "II", "III"][i], short(s.label, 30), "Проба", `${s.label}${s.objectId ? ` — ${labelOf(c, s.objectId)}` : ""}. Выберите — откроется химик: спектр, совпадения с библиотекой и пробы на кровь.`, { kind: "select", id: s.id, tab: "expert" }),
  );
  while (options.length < 3)
    options.push(opt(["I", "II", "III"][options.length], options.length ? "Других проб нет" : "Проб нет", "Что проверить", "Проб больше нет. Список «Что проверить дальше» подскажет, какой анализ сильнее всего различит версии.", { kind: "tab", tab: "next" }));
  return {
    scene: "scope", tab: "Спектр", plate: "Спектрометр", code: `Дело ${c.id} / химик`,
    label: "Пробы", count: `${c.samples.length} ${c.samples.length === 1 ? "проба" : c.samples.length < 5 && c.samples.length ? "пробы" : "проб"}`, title: "На шкале",
    description: "Пробы дела. Выберите — откроется химик по этой пробе.",
    gesture: "Поверните ручку или выберите участок. Выбор откроет химика по пробе.",
    options,
  };
}

export function etudesFor(v: CaseView): Etude[] {
  return [boardEtude(v), filmEtude(v), scopeEtude(v)];
}
