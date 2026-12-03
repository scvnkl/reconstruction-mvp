// Перемотка: люди в момент t и призрак выбранной версии.
// Кто где и откуда это известно — в people.ts: наблюдение, переход между наблюдениями (предположение),
// показания и версия рисуются по-разному и подписываются. Без наблюдений, показаний и версии людей нет.
import { Line } from "@react-three/drei";
import { useScene } from "../state/scene";
import type { Case, Hypothesis } from "../types/generated";
import { type NavGrid, heightAt } from "./navigation.ts";
import { C } from "./palette";
import { type Figure, personColor, versionFigure } from "./people.ts";
import { Person } from "./Person";
import type { Vec3 } from "./units.ts";

/** Пунктир пути по полу: каждые 100 мм берём высоту пола, чтобы линия шла по ступеням, а не по воздуху. */
function Route({ nav, points, color, xray }: { nav: NavGrid; points: Vec3[]; color: string; xray: boolean }) {
  if (points.length < 2) return null;
  const dense: Vec3[] = [];
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1], points[i]];
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[2] - a[2]) / 100));
    for (let k = i === 1 ? 0 : 1; k <= n; k++) {
      const x = a[0] + ((b[0] - a[0]) * k) / n;
      const z = a[2] + ((b[2] - a[2]) * k) / n;
      dense.push([x, heightAt(nav, x, z) + 15, z]);
    }
  }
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

export function TimeLayer({ c, nav, figures, hypotheses }: { c: Case; nav: NavGrid; figures: Figure[]; hypotheses: Hypothesis[] }) {
  const t = useScene((s) => s.t);
  const hid = useScene((s) => s.selectedHypothesisId);
  const h = hypotheses.find((x) => x.id === hid);
  const ghost = h ? versionFigure(c, nav, h, t) : null;
  return (
    <>
      {figures.map((f) => (
        <group key={f.key}>
          {f.route && f.walking && <Route nav={nav} points={f.route} color={personColor(c, f.objectId)} xray={false} />}
          <Person f={f} color={personColor(c, f.objectId)} />
        </group>
      ))}
      {ghost && (
        <>
          {ghost.route && <Route nav={nav} points={ghost.route} color={C.ghost} xray />}
          <Person f={ghost} color={C.ghost} />
        </>
      )}
    </>
  );
}
