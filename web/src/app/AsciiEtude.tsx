// React-обёртка над веб-компонентом <nit-ascii>. Элемент создаётся в useEffect и снимается при размонтировании;
// выбор пользователя приходит событием nit-select, внешний выбор передаётся атрибутом index (без анимации)
// или методом select (с «отдачей», как при клике по рисунку).
import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import "../vendor/nit-ascii/art.js";
import type { EtudeScene } from "./etudes";

interface NitAsciiElement extends HTMLElement {
  select: (i: number) => void;
}

export interface AsciiEtudeHandle {
  pluck: (i: number) => void;
}

export const AsciiEtude = forwardRef<AsciiEtudeHandle, { scene: EtudeScene; index: number; onSelect: (i: number) => void; legends?: string[] }>(
  function AsciiEtude({ scene, index, onSelect, legends }, handle) {
    const host = useRef<HTMLDivElement>(null);
    const el = useRef<NitAsciiElement | null>(null);
    const onSelectRef = useRef(onSelect);
    onSelectRef.current = onSelect;

    useEffect(() => {
      const e = document.createElement("nit-ascii") as NitAsciiElement;
      const listener = (ev: Event) => onSelectRef.current((ev as CustomEvent<{ index: number }>).detail.index);
      e.addEventListener("nit-select", listener);
      host.current?.append(e);
      el.current = e;
      return () => {
        e.removeEventListener("nit-select", listener);
        e.remove();
        el.current = null;
      };
    }, []);

    useEffect(() => {
      // сначала index, потом scene: смена сцены сбрасывает компонент к текущему index
      el.current?.setAttribute("index", String(index));
      if (el.current?.getAttribute("scene") !== scene) el.current?.setAttribute("scene", scene);
    }, [scene, index]);

    useEffect(() => {
      if (legends?.length) el.current?.setAttribute("legends", JSON.stringify(legends));
      else el.current?.removeAttribute("legends");
    }, [legends]);

    useImperativeHandle(handle, () => ({ pluck: (i: number) => el.current?.select(i) }), []);

    return <div ref={host} className="etude-canvas" />;
  },
);
