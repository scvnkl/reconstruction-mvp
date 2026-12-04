// Время, которое показывает сцена: при мелких шагах перемотки — догоняет плеер плавно (smoothTime.ts).
import { useEffect, useRef, useState } from "react";
import { useScene } from "../state/scene";
import { SMOOTH_MAX_S, approach } from "./smoothTime.ts";

export function useShownTime(): number | null {
  const t = useScene((s) => s.t);
  const playing = useScene((s) => s.playing);
  const [shown, setShown] = useState(t);
  const ref = useRef(t);
  useEffect(() => {
    if (t === null || ref.current === null || playing || Math.abs(t - ref.current) > SMOOTH_MAX_S) {
      ref.current = t;
      setShown(t);
      return;
    }
    let last = performance.now();
    let raf = requestAnimationFrame(function tick(now) {
      const next = approach(ref.current as number, t, Math.min(0.05, (now - last) / 1000));
      last = now;
      ref.current = next;
      setShown(next);
      if (next !== t) raf = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(raf);
  }, [t, playing]);
  return shown;
}
