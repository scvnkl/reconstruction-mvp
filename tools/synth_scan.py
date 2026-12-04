"""Синтетический скан .nitscan: комната с известными размерами, повёрнутая и сдвинутая, как её отдал бы RoomPlan.

Нужен тестам импорта (tests/test_scan.py) и сквозному тесту, а ещё чтобы попробовать «Новое дело из скана»
без iPad. Кадры камеры рисуются здесь же: грани ящиков заливаются цветом предмета, поэтому видно,
восстанавливает ли сервер цвета.

    python tools/synth_scan.py комната.nitscan            # прямоугольная комната с кадрами
    python tools/synth_scan.py угол.nitscan --shape l     # Г-образная, без кадров
"""
from __future__ import annotations

import argparse
import io
import json
import math
import sys
import zipfile
from dataclasses import dataclass, field
from pathlib import Path

import cv2
import numpy as np

CAPTURED = (1920, 1440)
SAVED = (960, 720)
FOCAL = 1450.0


@dataclass
class Item:
    category: str
    x: float  # центр в координатах дела, м
    z: float
    w: float
    h: float
    d: float
    yaw: float = 0.0  # градусы, как rotation.y
    color: tuple[int, int, int] = (128, 128, 128)  # RGB
    bottom: float = 0.0
    confidence: str = "high"


@dataclass
class Room:
    corners: list[tuple[float, float]]  # контур пола в координатах дела, м, по часовой на плане
    height: float = 2.7
    items: list[Item] = field(default_factory=list)
    doors: list[tuple[int, float, float]] = field(default_factory=list)  # стена, центр вдоль стены (м), ширина
    windows: list[tuple[int, float, float, float, float]] = field(default_factory=list)  # стена, центр, ширина, низ, высота


def lab_room() -> Room:
    """5,2 × 3,8 м: стол у окна, два стула, шкаф, тумба, диван под углом 30°, холодильник, дверь внизу плана."""
    return Room(
        corners=[(0, 0), (5.2, 0), (5.2, 3.8), (0, 3.8)],
        items=[
            Item("table", 1.2, 0.55, 1.4, 0.75, 0.8, yaw=3, color=(150, 98, 60)),
            Item("chair", 1.0, 1.25, 0.45, 0.9, 0.45, yaw=-4, color=(40, 70, 140)),
            Item("chair", 1.6, 1.25, 0.45, 0.9, 0.45, yaw=2, color=(40, 70, 140)),
            Item("storage", 4.9, 0.9, 1.2, 2.0, 0.6, yaw=90, color=(225, 220, 205)),
            Item("storage", 3.1, 0.25, 0.8, 0.6, 0.45, color=(90, 90, 95), confidence="low"),
            Item("sofa", 2.9, 2.4, 2.0, 0.85, 0.9, yaw=30, color=(120, 40, 45)),
            Item("refrigerator", 0.35, 3.0, 0.6, 1.8, 0.65, yaw=-90, color=(235, 235, 235)),
        ],
        doors=[(2, 0.9, 0.9)],  # стена 2 — нижняя (z = 3,8), считая от угла (5,2; 3,8) к (0; 3,8)
        windows=[(0, 1.3, 1.2, 0.9, 1.4)],
    )


def l_room() -> Room:
    """Г-образная: 6 × 4 м без угла 2,5 × 1,8 м."""
    return Room(
        corners=[(0, 0), (6, 0), (6, 2.2), (3.5, 2.2), (3.5, 4), (0, 4)],
        items=[Item("bed", 1.2, 1.2, 1.6, 0.5, 2.0, color=(200, 200, 210)), Item("stairs", 5.0, 1.0, 1.0, 1.4, 1.6)],
        doors=[(4, 1.0, 0.8)],
    )


def ry(deg: float) -> np.ndarray:
    a = math.radians(deg)
    return np.array([[math.cos(a), 0, math.sin(a)], [0, 1, 0], [-math.sin(a), 0, math.cos(a)]])


def m4(r: np.ndarray, t: np.ndarray) -> np.ndarray:
    m = np.eye(4)
    m[:3, :3], m[:3, 3] = r, t
    return m


def cols(m: np.ndarray) -> list[float]:
    return [round(float(v), 6) for v in m.T.reshape(-1)]


class World:
    """Дело (м) → мир ARKit: поворот вокруг Y, сдвиг, пол ниже начала (iPad в руке на высоте 1,3 м)."""

    def __init__(self, yaw: float = 23.0, shift: tuple[float, float, float] = (-1.7, -1.3, 0.9)):
        self.r = ry(yaw)
        self.t = np.array(shift)

    def m(self, local: np.ndarray) -> np.ndarray:
        return m4(self.r, self.t) @ local


def surface(world: World, a: tuple[float, float], b: tuple[float, float], y0: float, h: float) -> dict:
    """Стена, дверь или окно от a до b (м): локальная x — вдоль, y — вверх, z — нормаль."""
    ax = np.array([b[0] - a[0], 0, b[1] - a[1]], dtype=float)
    L = float(np.linalg.norm(ax))
    ax /= L
    up = np.array([0.0, 1, 0])
    nz = np.cross(ax, up)
    c = np.array([(a[0] + b[0]) / 2, y0 + h / 2, (a[1] + b[1]) / 2])
    m = world.m(m4(np.stack([ax, up, nz], axis=1), c))
    return {"transform": cols(m), "dimensions": [L, h, 0.0], "confidence": "high"}


def box_matrix(world: World, it: Item) -> np.ndarray:
    return world.m(m4(ry(it.yaw), np.array([it.x, it.bottom + it.h / 2, it.z])))


def look(eye: np.ndarray, target: np.ndarray) -> np.ndarray:
    zc = eye - target
    zc /= np.linalg.norm(zc)
    xc = np.cross([0.0, 1, 0], zc)
    xc /= np.linalg.norm(xc)
    yc = np.cross(zc, xc)
    return m4(np.stack([xc, yc, zc], axis=1), eye)


def render(world: World, room: Room, cam: np.ndarray) -> bytes:
    w, h = SAVED
    s = SAVED[0] / CAPTURED[0]
    fx = fy = FOCAL * s
    cx, cy = w / 2, h / 2
    img = np.full((h, w, 3), (178, 182, 186), np.uint8)
    eye = cam[:3, 3]
    faces = []
    for it in room.items:
        m = box_matrix(world, it)
        half = np.array([it.w, it.h, it.d]) / 2
        for axis in range(3):
            a, b = [i for i in range(3) if i != axis]
            for sign in (-1, 1):
                n = np.zeros(3)
                n[axis] = sign
                corners = []
                for u, v in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
                    p = n.copy()
                    p[a], p[b] = u, v
                    corners.append(m[:3, :3] @ (p * half) + m[:3, 3])
                nw = m[:3, :3] @ n
                ctr = np.mean(corners, axis=0)
                if np.dot(nw, eye - ctr) <= 0:
                    continue
                shade = 1.0 if axis == 1 else 0.9
                rgb = np.clip(np.array(it.color) * shade, 0, 255)
                faces.append((np.linalg.norm(ctr - eye), corners, (int(rgb[2]), int(rgb[1]), int(rgb[0]))))
    for _, corners, bgr in sorted(faces, key=lambda f: -f[0]):
        pc = (np.array(corners) - eye) @ cam[:3, :3]
        if (pc[:, 2] > -0.05).any():
            continue
        z = -pc[:, 2]
        uv = np.stack([fx * pc[:, 0] / z + cx, cy - fy * pc[:, 1] / z], axis=1)
        cv2.fillConvexPoly(img, np.round(uv).astype(np.int32), bgr, lineType=cv2.LINE_AA)
    ok, jpg = cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, 92])
    assert ok
    return jpg.tobytes()


def build(room: Room, world: World | None = None, frames: bool = True, folder: str = "Скан 1") -> bytes:
    """Пакет .nitscan (zip). Стены перечислены не по порядку — как у RoomPlan."""
    world = world or World()
    pts = room.corners
    walls = [surface(world, pts[i], pts[(i + 1) % len(pts)], 0, room.height) for i in range(len(pts))]
    for i, wl in enumerate(walls):
        wl["id"] = f"wall-{i}"
    order = [walls[i] for i in (2, 0, 3, 1, *range(4, len(walls)))]

    def on_wall(i: int, centre: float, width: float, y0: float, h: float) -> dict:
        a, b = np.array(pts[i]), np.array(pts[(i + 1) % len(pts)])
        t = (b - a) / np.linalg.norm(b - a)
        p0, p1 = a + t * (centre - width / 2), a + t * (centre + width / 2)
        return {**surface(world, tuple(p0), tuple(p1), y0, h), "parent": f"wall-{i}"}

    doors = [{"id": f"door-{k}", **on_wall(i, c, wd, 0, 2.05), "isOpen": False} for k, (i, c, wd) in enumerate(room.doors)]
    windows = [{"id": f"win-{k}", **on_wall(i, c, wd, y0, h)} for k, (i, c, wd, y0, h) in enumerate(room.windows)]
    objects = [{"id": f"obj-{k}", "category": it.category, "transform": cols(box_matrix(world, it)),
                "dimensions": [it.w, it.h, it.d], "confidence": it.confidence} for k, it in enumerate(room.items)]
    scan = {"format": "nitscan", "version": 1, "app": "synth_scan.py", "device": "синтетический скан",
            "system": "", "capturedAt": "2026-12-05T12:00:00Z", "walls": order, "doors": doors,
            "windows": windows, "openings": [], "floors": [], "objects": objects, "frames": []}
    files: dict[str, bytes] = {}
    if frames:
        xs = [p[0] for p in pts]
        zs = [p[1] for p in pts]
        cxr, czr = (min(xs) + max(xs)) / 2, (min(zs) + max(zs)) / 2
        eyes = [(0.5, 0.5), (cxr, 0.4), (max(xs) - 0.5, 0.5), (max(xs) - 0.4, czr), (max(xs) - 0.5, max(zs) - 0.5),
                (cxr, max(zs) - 0.4), (0.5, max(zs) - 0.5), (0.4, czr)]
        k = 0
        for ex, ez in eyes:
            for tx, tz, ty in ((cxr, czr, 0.6), (cxr * 0.6 + ex * 0.4, czr * 0.6 + ez * 0.4, 0.2)):
                k += 1
                cam = world.m(look(np.array([ex, 1.5, ez]), np.array([tx, ty, tz])))
                name = f"frames/{k:04d}.jpg"
                files[name] = render(world, room, cam)
                intr = [FOCAL, 0, 0, 0, FOCAL, 0, CAPTURED[0] / 2, CAPTURED[1] / 2, 1]
                scan["frames"].append({"file": name, "transform": cols(cam), "intrinsics": intr,
                                       "capturedSize": list(CAPTURED), "t": k * 0.7})
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr(f"{folder}/scan.json", json.dumps(scan, ensure_ascii=False, indent=1))
        for name, blob in files.items():
            z.writestr(f"{folder}/{name}", blob)
    return buf.getvalue()


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("out", type=Path)
    ap.add_argument("--shape", choices=["rect", "l"], default="rect")
    a = ap.parse_args()
    room = lab_room() if a.shape == "rect" else l_room()
    a.out.write_bytes(build(room, frames=a.shape == "rect"))
    print(f"записан {a.out} ({a.out.stat().st_size // 1024} КБ)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
