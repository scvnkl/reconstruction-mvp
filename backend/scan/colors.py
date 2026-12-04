"""Цвет мебели по кадрам камеры, без модели: проекция граней ящика в кадры и медиана пикселей.

RoomPlan цвета не отдаёт. Приложение сохраняет кадры с положением камеры (ARCamera.transform) и внутренними
параметрами (intrinsics). Для каждого предмета берём точки на гранях, видимых из камеры, отбрасываем закрытые
другими предметами и считаем медиану по всем кадрам. Камера ARKit смотрит вдоль −z, y вверх; кадр — в ориентации
сенсора, как его отдаёт ARFrame.capturedImage, поэтому intrinsics подходят к нему без поворота.
"""
from __future__ import annotations

import cv2
import numpy as np

from backend.scan.package import ScanPackage

GRID = np.linspace(-0.7, 0.7, 6)  # точки на гране — в середине, подальше от рёбер
MIN_PIXELS = 24
NEAR_M = 0.15
MARGIN_PX = 4


def _face_points() -> tuple[np.ndarray, np.ndarray]:
    """Точки на шести гранях единичного ящика [-1, 1]³ и их нормали."""
    pts, nrm = [], []
    for axis in range(3):
        a, b = [i for i in range(3) if i != axis]
        for sign in (-1.0, 1.0):
            for u in GRID:
                for v in GRID:
                    p = np.zeros(3)
                    p[axis], p[a], p[b] = sign, u, v
                    n = np.zeros(3)
                    n[axis] = sign
                    pts.append(p)
                    nrm.append(n)
    return np.array(pts), np.array(nrm)


UNIT_PTS, UNIT_NRM = _face_points()


def _mat(t: list[float]) -> np.ndarray:
    return np.asarray(t, dtype=float).reshape(4, 4).T


def _blocked(cam: np.ndarray, pts: np.ndarray, boxes: list[tuple[np.ndarray, np.ndarray]]) -> np.ndarray:
    """Отрезок камера → точка пересекает чужой ящик (метод плит в его локальных осях)."""
    hit = np.zeros(len(pts), dtype=bool)
    for m, half in boxes:
        r, t = m[:3, :3], m[:3, 3]
        o = r.T @ (cam - t)
        p = (pts - t) @ r
        d = p - o
        with np.errstate(divide="ignore", invalid="ignore"):
            t0 = (-half - o) / d
            t1 = (half - o) / d
        tmin = np.nanmax(np.minimum(t0, t1), axis=1)
        tmax = np.nanmin(np.maximum(t0, t1), axis=1)
        hit |= (tmax >= tmin) & (tmax > 0.02) & (tmin < 0.97)
    return hit


def object_colors(pkg: ScanPackage, frames: dict[str, bytes]) -> dict[str, tuple[str, int]]:
    """ID предмета → (#rrggbb, сколько кадров дали цвет). Предметы без надёжного цвета не попадают в ответ."""
    if not frames or not pkg.objects:
        return {}
    images = []
    for fr in pkg.frames:
        blob = frames.get(fr.file)
        if blob is None:
            continue
        img = cv2.imdecode(np.frombuffer(blob, np.uint8), cv2.IMREAD_COLOR)
        if img is None:
            continue
        k = np.asarray(fr.intrinsics, dtype=float).reshape(3, 3).T
        sx = img.shape[1] / fr.capturedSize[0]
        sy = img.shape[0] / fr.capturedSize[1]
        images.append((img, _mat(fr.transform), k[0, 0] * sx, k[1, 1] * sy, k[0, 2] * sx, k[1, 2] * sy))
    if not images:
        return {}
    boxes = [(_mat(o.transform), np.asarray(o.dimensions, dtype=float) / 2 * 0.98) for o in pkg.objects]
    out: dict[str, tuple[str, int]] = {}
    for i, o in enumerate(pkg.objects):
        m, half = boxes[i]
        r, t = m[:3, :3], m[:3, 3]
        pts = UNIT_PTS * half @ r.T + t
        nrm = UNIT_NRM @ r.T
        others = boxes[:i] + boxes[i + 1:]
        samples = []
        used = 0
        for img, cam_m, fx, fy, cx, cy in images:
            cam = cam_m[:3, 3]
            vis = np.einsum("ij,ij->i", nrm, cam - pts) > 0
            pc = (pts - cam) @ cam_m[:3, :3]
            z = -pc[:, 2]
            ok = vis & (z > NEAR_M)
            u = fx * pc[:, 0] / np.where(z > 0, z, 1) + cx
            v = cy - fy * pc[:, 1] / np.where(z > 0, z, 1)
            h, w = img.shape[:2]
            ok &= (u >= MARGIN_PX) & (u < w - MARGIN_PX) & (v >= MARGIN_PX) & (v < h - MARGIN_PX)
            if not ok.any():
                continue
            ok[ok] &= ~_blocked(cam, pts[ok], others)
            if ok.sum() < 4:
                continue
            px = img[v[ok].astype(int), u[ok].astype(int)]
            samples.append(px)
            used += 1
        if not samples:
            continue
        allpx = np.concatenate(samples)
        if len(allpx) < MIN_PIXELS:
            continue
        b, g, r_ = np.median(allpx, axis=0)
        out[o.id] = (f"#{int(r_):02x}{int(g):02x}{int(b):02x}", used)
    return out
