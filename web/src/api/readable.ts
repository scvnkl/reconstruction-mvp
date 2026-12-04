// Что показать человеку из недописанного ответа модели. Модель обязана отвечать JSON: его проверяет страж
// и из него собирается матрица. Но смотреть на JSON эксперту незачем, поэтому лента показывает только
// текст из ответа (названия версий, обоснования, что проверить, вывод сверки), связными строками, по мере генерации.
// Разбор терпит обрыв на любом знаке: недописанная строка показывается как есть.

import type { Check, ExpertResponse, Hypothesis } from "../types/generated";

export type Seg = string | number;
export interface Piece {
  path: Seg[];
  value: string | number | boolean | null;
  /** строка дописана (закрывающая кавычка уже пришла) */
  done: boolean;
}

interface Frame {
  kind: "obj" | "arr";
  seg: Seg | null;
  key: string | null;
  index: number;
  wantKey: boolean;
}

function readString(s: string, i: number): { value: string; end: number; done: boolean } {
  // i — индекс открывающей кавычки
  let out = "";
  for (let j = i + 1; j < s.length; j++) {
    const ch = s[j];
    if (ch === '"') return { value: out, end: j + 1, done: true };
    if (ch !== "\\") {
      out += ch;
      continue;
    }
    const nx = s[j + 1];
    if (nx === undefined) break;
    if (nx === "u") {
      const hex = s.slice(j + 2, j + 6);
      if (hex.length < 4) break;
      out += String.fromCharCode(parseInt(hex, 16));
      j += 5;
    } else {
      out += ({ n: "\n", t: "\t", r: "", b: "", f: "" } as Record<string, string>)[nx] ?? nx;
      j += 1;
    }
  }
  return { value: out, end: s.length, done: false };
}

/** Все значения из (возможно, недописанного) JSON с путями к ним. Текст до первой «{» пропускается. */
export function scanJson(text: string): Piece[] {
  const out: Piece[] = [];
  const start = text.indexOf("{");
  if (start < 0) return out;
  const stack: Frame[] = [];
  const slot = (): Seg[] => {
    const path = stack.slice(1).map((f) => f.seg as Seg);
    const top = stack[stack.length - 1];
    if (top) path.push(top.kind === "obj" ? (top.key ?? "") : top.index);
    return path;
  };
  let i = start;
  while (i < text.length) {
    const ch = text[i];
    const top = stack[stack.length - 1];
    if (/\s/.test(ch) || ch === ":") {
      i++;
      continue;
    }
    if (ch === "{" || ch === "[") {
      const seg = top ? (top.kind === "obj" ? top.key : top.index) : null;
      stack.push({ kind: ch === "{" ? "obj" : "arr", seg, key: null, index: 0, wantKey: ch === "{" });
      i++;
      continue;
    }
    if (ch === "}" || ch === "]") {
      stack.pop();
      if (!stack.length) break;
      i++;
      continue;
    }
    if (ch === ",") {
      if (top?.kind === "obj") top.wantKey = true;
      else if (top) top.index++;
      i++;
      continue;
    }
    if (ch === '"') {
      const r = readString(text, i);
      if (top?.kind === "obj" && top.wantKey) {
        top.key = r.value;
        top.wantKey = false;
      } else out.push({ path: slot(), value: r.value, done: r.done });
      if (!r.done) break;
      i = r.end;
      continue;
    }
    const lit = /^(-?\d[\d.eE+-]*|true|false|null)/.exec(text.slice(i, i + 32));
    if (!lit) {
      i++;
      continue;
    }
    const v = lit[1];
    out.push({ path: slot(), value: v === "true" ? true : v === "false" ? false : v === "null" ? null : Number(v), done: true });
    i += v.length;
  }
  return out;
}

export interface ReadLine {
  tone: "head" | "text" | "yes" | "no" | "ask";
  text: string;
  /** Короткая пометка перед строкой: статус вывода эксперта («вычислено», «гипотеза»). */
  tag?: string;
}

const CATEGORY: Record<string, string> = { accident: "несчастный случай", crime: "преступление", other: "другое" };
const VERDICT: Record<string, string> = { consistent: "согласуется с уликами", inconsistent: "не согласуется с уликами", gaps: "есть пробелы" };

/** Собрать значения в записи по первым индексам: hypotheses[0] → { id, title, … }. */
function group(pieces: Piece[], root: string): Map<number, Piece[]> {
  const m = new Map<number, Piece[]>();
  for (const p of pieces)
    if (p.path[0] === root && typeof p.path[1] === "number") {
      const list = m.get(p.path[1]) ?? [];
      list.push({ ...p, path: p.path.slice(2) });
      m.set(p.path[1], list);
    }
  return m;
}
const field = (ps: Piece[], ...path: Seg[]) => ps.find((p) => p.path.length === path.length && p.path.every((s, k) => s === path[k]))?.value;
const str = (v: unknown) => (typeof v === "string" ? v : "");

/** Строки ленты детектива: версия — заголовком, под ней обоснования предсказаний; ниже — что проверить. */
export function detectiveText(text: string): ReadLine[] {
  const pieces = scanJson(text);
  const lines: ReadLine[] = [];
  for (const [i, ps] of group(pieces, "hypotheses")) {
    const id = str(field(ps, "id")) || `H${i + 1}`;
    const title = str(field(ps, "title"));
    const cat = CATEGORY[str(field(ps, "category"))];
    if (title || cat) lines.push({ tone: "head", text: `${id}. ${title}${cat ? ` — ${cat}` : ""}` });
    for (const [, pr] of group(ps, "predictions")) {
      const why = str(field(pr, "rationale"));
      if (!why) continue;
      const expect = field(pr, "expect");
      lines.push({ tone: expect === false ? "no" : "yes", text: why });
    }
  }
  for (const [, ps] of group(pieces, "checks")) {
    const label = str(field(ps, "label"));
    if (!label) continue;
    const options = ps.filter((p) => p.path[0] === "options").map((p) => str(p.value)).filter(Boolean);
    lines.push({ tone: "ask", text: `Проверить: ${label}${options.length ? ` (${options.join(" / ")})` : ""}` });
  }
  for (const [, ps] of group(pieces, "proposedThreads")) {
    const note = str(field(ps, "note")) || str(field(ps, "rationale"));
    if (note) lines.push({ tone: "text", text: `Нить: ${note}` });
  }
  return lines.length ? lines : plain(text);
}

/** Строки ленты сверки: вердикт, вывод, где версия не права, что подтверждено, чего не хватает. */
export function reviewText(text: string): ReadLine[] {
  const pieces = scanJson(text);
  const lines: ReadLine[] = [];
  const verdict = VERDICT[str(field(pieces, "verdict"))];
  if (verdict) lines.push({ tone: "head", text: `Вердикт: ${verdict}` });
  const summary = str(field(pieces, "summary"));
  if (summary) lines.push({ tone: "text", text: summary });
  for (const [, ps] of group(pieces, "wrong")) if (str(field(ps, "text"))) lines.push({ tone: "no", text: str(field(ps, "text")) });
  for (const [, ps] of group(pieces, "supported")) if (str(field(ps, "text"))) lines.push({ tone: "yes", text: str(field(ps, "text")) });
  for (const p of pieces) if (p.path[0] === "missing" && str(p.value)) lines.push({ tone: "ask", text: `Не хватает: ${str(p.value)}` });
  return lines.length ? lines : plain(text);
}

const FINDING: Record<string, string> = { fact: "факт", computed: "вычислено", hypothesis: "гипотеза", unknown: "неизвестно" };

/** Строки ленты эксперта: выводы с пометкой статуса, чего расчёт не доказывает, предложенные нити. */
export function expertText(text: string): ReadLine[] {
  const pieces = scanJson(text);
  const lines: ReadLine[] = [];
  for (const [, ps] of group(pieces, "findings")) {
    const t = str(field(ps, "text"));
    if (!t) continue;
    const tag = FINDING[str(field(ps, "status"))];
    lines.push(tag ? { tone: "text", text: t, tag } : { tone: "text", text: t });
  }
  const limits = pieces.filter((p) => p.path[0] === "limitations" && str(p.value)).map((p) => str(p.value));
  if (limits.length) {
    lines.push({ tone: "head", text: "Чего это не доказывает" });
    for (const t of limits) lines.push({ tone: "no", text: t });
  }
  for (const [, ps] of group(pieces, "proposedThreads")) {
    const note = str(field(ps, "note"));
    if (note) lines.push({ tone: "ask", text: `Нить на проверку: ${note}` });
  }
  return lines.length ? lines : plain(text);
}

/** Модель ещё не начала JSON (или пишет прозой): показываем прозу, но не код и не служебные знаки. */
function plain(text: string): ReadLine[] {
  const before = text.split("{")[0].replace(/```[a-z]*/gi, "").trim();
  return before ? [{ tone: "text", text: before }] : [];
}

/**
 * Итог без потока (старый сервер, учебный пример) — в том же виде, что пишет модель: лента напечатает его
 * теми же строками. Только поля, которые лента показывает; служебных полей в нём нет.
 */
export function detectiveAnswer(hypotheses: Hypothesis[], checks: Check[] = []): string {
  return JSON.stringify({
    hypotheses: hypotheses.map((h) => ({ id: h.id, title: h.title, category: h.category, predictions: h.predictions.map((p) => ({ expect: p.expect, rationale: p.rationale })) })),
    checks: checks.map((c) => ({ label: c.label, options: c.options })),
  });
}

export function expertAnswer(r: Pick<ExpertResponse, "findings" | "limitations">): string {
  return JSON.stringify({ findings: r.findings.map((f) => ({ text: f.text, status: f.status })), limitations: r.limitations });
}
