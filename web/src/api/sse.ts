// Разбор потокового ответа сервера (text/event-stream). Текст из недописанного ответа модели — api/readable.ts.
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

