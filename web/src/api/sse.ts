// Разбор потокового ответа сервера (text/event-stream) и того, что уже видно из недописанного ответа модели.
import type { AgentEvent } from "../types/generated";

/** Разобрать текст text/event-stream: события целиком и непрочитанный хвост. */
export function parseSse(buffer: string): { events: AgentEvent[]; rest: string } {
  const frames = buffer.split(/\r?\n\r?\n/);
  const rest = frames.pop() ?? "";
  const events: AgentEvent[] = [];
  for (const frame of frames) {
    const data = frame
      .split(/\r?\n/)
      .filter((l) => l.startsWith("data:"))
      .map((l) => l.slice(5).trimStart())
      .join("\n");
    if (data) events.push(JSON.parse(data) as AgentEvent);
  }
  return { events, rest };
}

/**
 * Названия версий из ещё недописанного JSON детектива: модель пишет {"hypotheses": [{"title": "…", …}, …]},
 * и каждое законченное название можно показать сразу, не дожидаясь конца ответа.
 */
export function titlesSoFar(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/"title"\s*:\s*"((?:[^"\\]|\\.)*)"/g)) {
    try {
      out.push(JSON.parse(`"${m[1]}"`) as string);
    } catch {
      out.push(m[1]);
    }
  }
  return out;
}
