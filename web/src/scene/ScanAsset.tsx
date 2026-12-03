// Скан комнаты: меш (GLB/GLTF) и сплаты (PLY, SPZ, SPLAT, KSPLAT через Spark).
// Совмещение со схемой дела — по controlPoints (umeyama.ts). Меш нужен и под сплатами: по нему работают клики.
import { useLoader, useThree, type ThreeEvent } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import type { Alignment } from "./umeyama.ts";
import type { Vec3 } from "./units.ts";

export interface Pick {
  roomMm: Vec3;
  scan: Vec3;
}

function Aligned({ a, children }: { a: Alignment; children: React.ReactNode }) {
  const [x, y, z, w] = a.quaternion;
  return (
    <group position={a.translation} quaternion={[x, y, z, w]} scale={a.scale}>
      {children}
    </group>
  );
}

export function ScanMesh({ url, a, visible, onPick }: { url: string; a: Alignment; visible: boolean; onPick: (p: Pick) => void }) {
  const gltf = useLoader(GLTFLoader, url);
  const scene = useMemo(() => gltf.scene.clone(true), [gltf]);
  const inner = useRef<THREE.Group>(null);
  const world = useRef<THREE.Group>(null);
  useEffect(() => {
    scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        // невидимый меш всё равно участвует в raycast
        const mats = Array.isArray(m.material) ? m.material : [m.material];
        mats.forEach((mat) => {
          mat.transparent = !visible;
          mat.opacity = visible ? 1 : 0;
          mat.depthWrite = visible;
          mat.colorWrite = visible;
        });
      }
    });
  }, [scene, visible]);
  const click = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    const scan = inner.current!.worldToLocal(e.point.clone());
    const room = world.current!.worldToLocal(e.point.clone()); // группа мира в мм
    onPick({ roomMm: [room.x, room.y, room.z], scan: [scan.x, scan.y, scan.z] });
  };
  return (
    <group ref={world}>
      <Aligned a={a}>
        <group ref={inner} onClick={click}>
          <primitive object={scene} />
        </group>
      </Aligned>
    </group>
  );
}

export function ScanSplat({ url, a, onError }: { url: string; a: Alignment; onError: (msg: string) => void }) {
  const gl = useThree((s) => s.gl);
  const threeScene = useThree((s) => s.scene);
  const holder = useRef<THREE.Group>(null);
  useEffect(() => {
    let disposed = false;
    const cleanup: (() => void)[] = [];
    import("@sparkjsdev/spark")
      .then(async ({ SparkRenderer, SplatMesh }) => {
        if (disposed || !holder.current) return;
        const spark = new SparkRenderer({ renderer: gl });
        threeScene.add(spark);
        cleanup.push(() => threeScene.remove(spark));
        const splat = new SplatMesh({ url });
        holder.current.add(splat);
        cleanup.push(() => {
          holder.current?.remove(splat);
          splat.dispose();
        });
        await splat.initialized;
      })
      .catch((e: unknown) => !disposed && onError(`сплаты не загрузились: ${e instanceof Error ? e.message : String(e)}`));
    return () => {
      disposed = true;
      cleanup.forEach((f) => f());
    };
  }, [gl, threeScene, url, onError]);
  return (
    <Aligned a={a}>
      <group ref={holder} />
    </Aligned>
  );
}
