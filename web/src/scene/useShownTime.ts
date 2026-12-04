// Время, которое показывает сцена: при мелких шагах перемотки — догоняет плеер плавно (smoothTime.ts).
//
// Во время воспроизведения и при больших прыжках хук просто возвращает время плеера и НЕ вызывает setState:
// плеер меняет время каждый кадр, и setState в эффекте на каждый кадр внутри холста three копил вложенные
// обновления — через ~50 кадров React останавливал сцену ошибкой «Maximum update depth exceeded» (#185).
// Состояние живёт только пока идёт плавное догоняние после ручной перемотки, и обновляется из requestAnimationFrame.
import { useEffect, useRef, useState } from "react";
import { useScene } from "../state/scene";
import { SMOOTH_MAX_S, approach } from "./smoothTime.ts";

export function useShownTime(): number | null {
  const t = useScene((s) => s.t);
  const playing = useScene((s) => s.playing);
  // промежуточное время, пока сцена догоняет плеер; null — показываем время плеера как есть
  const [gliding, setGliding] = useState<number | null>(null);
  // последнее показанное время: от него начинается догоняние
  const shown = useRef(t);
  const glidingRef = useRef<number | null>(null);
  useEffect(() => {
    const from = shown.current;
    if (t === null || from === null || playing || from === t || Math.abs(t - from) > SMOOTH_MAX_S) {
      shown.current = t;
      // setState только если сцена догоняла: даже setState с тем же значением внутри холста — лишнее обновление
      if (glidingRef.current !== null) {
        glidingRef.current = null;
        setGliding(null);
      }
      return;
    }
    let last = performance.now();
    let raf = requestAnimationFrame(function tick(now) {
      const next = approach(shown.current as number, t, Math.min(0.05, (now - last) / 1000));
      last = now;
      shown.current = next;
      glidingRef.current = next === t ? null : next;
      setGliding(glidingRef.current);
      if (next !== t) {
        raf = requestAnimationFrame(tick);
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [t, playing]);
  return gliding ?? t;
}
