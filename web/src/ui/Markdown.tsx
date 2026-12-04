// Показ отчёта: блоки из markdown.ts превращаются в элементы React (без innerHTML).
// ref — ссылки на записи дела: код `src_…` в тексте становится кнопкой, которая открывает материал.
import { createContext, useContext, type ReactNode } from "react";
import { parseMarkdown, type Inline } from "./markdown";

/** Код из отчёта → ссылка на запись дела или null (остаётся кодом). */
export type RefRenderer = (code: string, key: number) => ReactNode | null;
const Ref = createContext<RefRenderer | null>(null);

function Inl({ parts }: { parts: Inline[] }) {
  const ref = useContext(Ref);
  return (
    <>
      {parts.map((x, i): ReactNode => {
        if (x.type === "b") return <strong key={i}>{x.text}</strong>;
        if (x.type === "code") return ref?.(x.text, i) ?? <code key={i}>{x.text}</code>;
        if (x.type === "a")
          return (
            <a key={i} href={x.href} target="_blank" rel="noreferrer">
              {x.text}
            </a>
          );
        return x.text;
      })}
    </>
  );
}

export function Markdown({ text, refs = null }: { text: string; refs?: RefRenderer | null }) {
  return (
    <Ref.Provider value={refs}>
      {parseMarkdown(text).map((b, i) => {
        switch (b.type) {
          case "h": {
            const H = (b.level === 1 ? "h1" : b.level === 2 ? "h2" : b.level === 3 ? "h3" : "h4") as "h1";
            return (
              <H key={i}>
                <Inl parts={b.text} />
              </H>
            );
          }
          case "p":
            return (
              <p key={i}>
                <Inl parts={b.text} />
              </p>
            );
          case "quote":
            return (
              <blockquote key={i}>
                <Inl parts={b.text} />
              </blockquote>
            );
          case "ul":
            return (
              <ul key={i}>
                {b.items.map((it, j) => (
                  <li key={j}>
                    <Inl parts={it} />
                  </li>
                ))}
              </ul>
            );
          case "table":
            return (
              <div key={i} className="md-table">
                <table>
                  <thead>
                    <tr>
                      {b.head.map((h, j) => (
                        <th key={j} scope="col">
                          <Inl parts={h} />
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {b.rows.map((r, j) => (
                      <tr key={j}>
                        {r.map((cell, k) => (
                          <td key={k}>
                            <Inl parts={cell} />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
        }
      })}
    </Ref.Provider>
  );
}
