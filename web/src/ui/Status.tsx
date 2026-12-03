// Значок статуса: рисунок + слово. Цвет только помогает, читается и в оттенках серого.
import type { Tone } from "./labels";

const ICON: Record<Tone, string> = {
  ok: "M3 8.5 6.5 12 13 4.5", // галочка
  bad: "M4 4l8 8M12 4l-8 8", // крест
  unknown: "M6 6a2 2 0 1 1 2.6 1.9c-.4.2-.6.5-.6.9V10M8 12.4v.1", // вопрос
  conflict: "M8 2.5 14 13H2zM8 6.5v3M8 11.3v.1", // треугольник
  info: "M3 8h10M8 3v10", // плюс: посчитано
};

export function Status({ tone, text, title }: { tone: Tone; text: string; title?: string }) {
  return (
    <span className={`status status--${tone}`} title={title}>
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path d={ICON[tone]} />
      </svg>
      {text}
    </span>
  );
}
