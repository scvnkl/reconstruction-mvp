// Перемотка: люди в момент t и призрак выбранной версии.
// Кто где и откуда это известно — в people.ts: наблюдение, переход между наблюдениями (предположение),
// показания и версия рисуются по-разному и подписываются. Без наблюдений, показаний и версии людей нет.
import { Line } from "@react-three/drei";
import { useMemo } from "react";
import { useScene } from "../state/scene";
import type { Case, Hypothesis } from "../types/generated";
import { type NavGrid, heightAt } from "./navigation.ts";
import { C } from "./palette";
import { type Figure, personColor, versionFigure } from "./people.ts";
import { type Reenactment, reenactAt } from "./reenact.ts";
import { poolTexture, roundDropTexture } from "./textures.ts";
import { Person } from "./Person";
import type { Vec3 } from "./units.ts";

/** Пунктир пути по полу: каждые 100 мм берём высоту пола, чтобы линия шла по ступеням, а не по воздуху. */
function Route({ nav, points, color, xray }: { nav: NavGrid; points: Vec3[]; color: string; xray: boolean }) {
  // путь один и тот же весь переход: линию строим один раз, а не на каждом кадре плеера
  const key = points.map((p) => `${Math.round(p[0])},${Math.round(p[2])}`).join(";");
  const dense = useMemo(() => {
    const out: Vec3[] = [];
    for (let i = 1; i < points.length; i++) {
      const [a, b] = [points[i - 1], points[i]];
      const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[2] - a[2]) / 100));
      for (let k = i === 1 ? 0 : 1; k <= n; k++) {
        const x = a[0] + ((b[0] - a[0]) * k) / n;
        const z = a[2] + ((b[2] - a[2]) * k) / n;
        out.push([x, heightAt(nav, x, z) + 15, z]);
      }
    }
    return out;
  }, [nav, key]); // eslint-disable-line react-hooks/exhaustive-deps
  if (dense.length < 2) return null;
  return (
    <Line
      points={dense}
      color={color}
      lineWidth={2}
      dashed
      dashSize={120}
      gapSize={80}
      transparent
      opacity={xray ? 1 : 0.7}
      depthTest={!xray}
      renderOrder={xray ? 10 : 0}
    />
  );
}

/** Кровь по версии: лужа под головой растёт около полутора минут, капли появляются, когда тело проходит над ними.
 * Это не найденные следы, а то, что версия предсказывает: рисуется приглушённо. */
function VersionBlood({ r, nav, t }: { r: Reenactment; nav: NavGrid; t: number }) {
  const pool = r.pool;
  const grow = pool ? Math.min(1, Math.max(0, (t - pool.from) / 90)) : 0;
  const drops = r.trail.filter((d) => d.t <= t);
  return (
    <>
      {pool && grow > 0 && (
        <mesh
          position={[pool.at[0], heightAt(nav, pool.at[0], pool.at[2]) + 4, pool.at[2]]}
          rotation={[-Math.PI / 2, 0, 0.7]}
          scale={[1, 1, 1].map((v) => v * (120 + 330 * Math.sqrt(grow))) as Vec3}
          renderOrder={2}
        >
          <planeGeometry args={[2, 2]} />
          <meshStandardMaterial map={poolTexture()} transparent opacity={0.85} roughness={0.25} depthWrite={false} polygonOffset polygonOffsetFactor={-3} />
        </mesh>
      )}
      {drops.map((d, i) => (
        <mesh key={i} position={[d.at[0], heightAt(nav, d.at[0], d.at[2]) + 3, d.at[2]]} rotation={[-Math.PI / 2, 0, i * 1.7]} renderOrder={2}>
          <planeGeometry args={[46 + (i % 3) * 14, 46 + (i % 3) * 14]} />
          <meshStandardMaterial map={roundDropTexture()} transparent opacity={0.85} depthWrite={false} polygonOffset polygonOffsetFactor={-2} />
        </mesh>
      ))}
    </>
  );
}

export function TimeLayer({ c, nav, figures, hypotheses, reen }: { c: Case; nav: NavGrid; figures: Figure[]; hypotheses: Hypothesis[]; reen: Reenactment | null }) {
  const t = useScene((s) => s.t);
  const hid = useScene((s) => s.selectedHypothesisId);
  const h = hypotheses.find((x) => x.id === hid);
  // реконструкция события, если версия его описывает; иначе — одна фигура-призрак, как раньше
  const actors = h && reen && t !== null ? reenactAt(reen, nav, t, h.title) : [];
  const ghost = h && !reen ? versionFigure(c, nav, h, t) : null;
  // предполагаемая фигура того же человека не нужна, когда версия показывает его самого
  const shown = figures.filter((f) => !(f.kind === "assumed" && actors.some((a) => a.objectId === f.objectId)));
  return (
    <>
      {shown.map((f) => (
        <group key={f.key}>
          {f.route && f.walking && <Route nav={nav} points={f.route} color={personColor(c, f.objectId)} xray={false} />}
          <Person f={f} color={personColor(c, f.objectId)} />
        </group>
      ))}
      {actors.map((f) => (
        <group key={f.key}>
          {f.route && (f.walking || f.action?.kind === "dragged") && <Route nav={nav} points={f.route} color={C.ghost} xray />}
          <Person f={f} color={C.ghost} />
        </group>
      ))}
      {reen && h && t !== null && <VersionBlood r={reen} nav={nav} t={t} />}
      {ghost && (
        <>
          {ghost.route && <Route nav={nav} points={ghost.route} color={C.ghost} xray />}
          <Person f={ghost} color={C.ghost} />
        </>
      )}
    </>
  );
}
