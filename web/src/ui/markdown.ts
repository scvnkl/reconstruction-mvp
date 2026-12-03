// Разбор Markdown отчёта в блоки. Только то, что пишет сервер: заголовки, абзацы, списки, таблицы, цитаты,
// **жирный**, `код`, [ссылки](адрес). Без HTML и без внешних библиотек — отчёт показывается офлайн.
export type Inline = { type: "text" | "b" | "code"; text: string } | { type: "a"; text: string; href: string };
export type Block =
  | { type: "h"; level: number; text: Inline[] }
  | { type: "p"; text: Inline[] }
  | { type: "quote"; text: Inline[] }
  | { type: "ul"; items: Inline[][] }
  | { type: "table"; head: Inline[][]; rows: Inline[][][] };

export function inline(s: string): Inline[] {
  const out: Inline[] = [];
  const re = /\*\*(.+?)\*\*|`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)\)/g;
  let pos = 0;
  for (let m = re.exec(s); m; m = re.exec(s)) {
    if (m.index > pos) out.push({ type: "text", text: s.slice(pos, m.index) });
    if (m[1] !== undefined) out.push({ type: "b", text: m[1] });
    else if (m[2] !== undefined) out.push({ type: "code", text: m[2] });
    else out.push({ type: "a", text: m[3], href: m[4] });
    pos = m.index + m[0].length;
  }
  if (pos < s.length) out.push({ type: "text", text: s.slice(pos) });
  return out.map((x) => (x.type === "text" ? { ...x, text: x.text.replace(/\\\|/g, "|") } : x));
}

const cells = (line: string) =>
  line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split(/(?<!\\)\|/)
    .map((x) => inline(x.trim()));

export function parseMarkdown(md: string): Block[] {
  const lines = md.split("\n");
  const out: Block[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) continue;
    const h = /^(#{1,4})\s+(.*)$/.exec(line);
    if (h) {
      out.push({ type: "h", level: h[1].length, text: inline(h[2]) });
    } else if (line.startsWith("|")) {
      const head = cells(line);
      const rows: Inline[][][] = [];
      i += 1; // строка |---|
      while (i + 1 < lines.length && lines[i + 1].startsWith("|")) rows.push(cells(lines[++i]));
      out.push({ type: "table", head, rows });
    } else if (line.startsWith("- ")) {
      const items = [inline(line.slice(2))];
      while (i + 1 < lines.length && lines[i + 1].startsWith("- ")) items.push(inline(lines[++i].slice(2)));
      out.push({ type: "ul", items });
    } else if (line.startsWith("> ")) {
      out.push({ type: "quote", text: inline(line.slice(2)) });
    } else {
      out.push({ type: "p", text: inline(line) });
    }
  }
  return out;
}
