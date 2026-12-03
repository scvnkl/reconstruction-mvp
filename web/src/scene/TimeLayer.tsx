// Перемотка: подтверждённые положения в окрестности t и призрак выбранной версии.
// Между наблюдениями без версии ничего не двигается.
import { Html, Line } from "@react-three/drei";
import { useScene } from "../state/scene";
import type { Case, Hypothesis } from "../types/generated";
import { observationsNear } from "./caseGeometry.ts";
import { C } from "./palette";
import { clockAt, ru } from "./units.ts";
import { ghostPosition, versionWaypoints } from "./versions.ts";

function People({ c }: { c: Case }) {
  const t = useScene((s) => s.t);
  const select = useScene.getState().select;
  const near = observationsNear(c, t).filter((o) => o.positionMm);
  return (
    <>
      {near.map(({ obs, label, positionMm }, i) => {
        const [x, , z] = positionMm!;
        const dx = (i % 3) * 160 - 160; // несколько человек в одной зоне не накладываются
        return (
          <group key={obs.id} position={[x + dx, 0, z]}>
            <mesh
              position={[0, 8, 0]}
              rotation={[-Math.PI / 2, 0, 0]}
              onClick={(e) => (e.stopPropagation(), select(obs.objectId))}
            >
              <ringGeometry args={[110, 150, 32]} />
              <meshBasicMaterial color={C.person} />
            </mesh>
            <mesh position={[0, 600, 0]}>
              <cylinderGeometry args={[6, 6, 1200, 6]} />
              <meshBasicMaterial color={C.person} />
            </mesh>
            <Html position={[0, 0, 0]}>
              <div className="scene-label person">
                {label.split(",")[0]}, {clockAt(c.startClock, obs.t as number)}
                <small>наблюдение {obs.id}</small>
              </div>
            </Html>
          </group>
        );
      })}
    </>
  );
}

function Ghost({ c, h }: { c: Case; h: Hypothesis }) {
  const t = useScene((s) => s.t);
  const path = versionWaypoints(c, h);
  const at = ghostPosition(path, t);
  if (!at) return null;
  const head = at.heightMm ? (at.heightMm[0] + at.heightMm[1]) / 2 : 1650;
  const lying = head < 600; // версия помещает голову у пола: призрак лежит
  const bodyLen = lying ? 1500 : Math.max(500, head - 250);
  const [x, , z] = at.positionMm;
  return (
    <group>
      {path.length > 1 && (
        <Line
          points={path.map(
            (w) =>
              [w.positionMm[0], 15, w.positionMm[2]] as [
                number,
                number,
                number,
              ],
          )}
          color={C.ghost}
          lineWidth={2}
          dashed
          dashSize={120}
          gapSize={80}
          depthTest={false}
          renderOrder={10}
        />
      )}
      <group position={[x, 0, z]}>
        {lying ? (
          <mesh
            position={[0, 160, 0]}
            rotation={[0, 0, Math.PI / 2]}
            renderOrder={10}
          >
            <capsuleGeometry args={[150, bodyLen - 300, 6, 12]} />
            <meshStandardMaterial
              color={C.ghost}
              transparent
              opacity={0.45}
              depthWrite={false}
              depthTest={false}
            />
          </mesh>
        ) : (
          <>
            <mesh position={[0, bodyLen / 2, 0]} renderOrder={10}>
              <capsuleGeometry
                args={[170, Math.max(10, bodyLen - 340), 6, 12]}
              />
              <meshStandardMaterial
                color={C.ghost}
                transparent
                opacity={0.45}
                depthWrite={false}
                depthTest={false}
              />
            </mesh>
            <mesh position={[0, head, 0]} renderOrder={10}>
              <sphereGeometry args={[110, 20, 12]} />
              <meshStandardMaterial
                color={C.ghost}
                transparent
                opacity={0.55}
                depthWrite={false}
                depthTest={false}
              />
            </mesh>
          </>
        )}
        <Html position={[0, (lying ? 400 : head) + 150, 0]}>
          <div className="scene-label ghost">
            Версия {h.id}: {h.title}
            <small>
              {at.note}
              {at.heightMm
                ? `; голова на высоте ${ru(at.heightMm[0] / 1000, 1)}–${ru(at.heightMm[1] / 1000, 1)} м`
                : ""}
            </small>
          </div>
        </Html>
      </group>
    </group>
  );
}

export function TimeLayer({
  c,
  hypotheses,
}: {
  c: Case;
  hypotheses: Hypothesis[];
}) {
  const hid = useScene((s) => s.selectedHypothesisId);
  const h = hypotheses.find((x) => x.id === hid);
  return (
    <>
      <People c={c} />
      {h && <Ghost c={c} h={h} />}
    </>
  );
}
