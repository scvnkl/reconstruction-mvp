"""Двумерные измерения цветных меток на калиброванном снимке."""
from __future__ import annotations

import math
from dataclasses import dataclass
from pathlib import Path

import cv2
import numpy as np


@dataclass(frozen=True)
class StainCandidate:
    bbox_px: tuple[int, int, int, int]
    center_px: tuple[float, float] | None = None
    width_mm: float | None = None
    length_mm: float | None = None
    axis_deg: float | None = None  # от up по часовой стрелке, по модулю 180
    tip_deg: float | None = None  # заметный выступ на снимке, по модулю 360
    rejected: str | None = None


def _measure(component, bbox, scale, up):
    x, y, _, _ = bbox
    # Масштаб фильтра связан с толщиной фигуры и не зависит от размера всего фото.
    padded = cv2.copyMakeBorder(component, 1, 1, 1, 1, cv2.BORDER_CONSTANT, value=0)
    thickness = cv2.distanceTransform(padded, cv2.DIST_L2, 5).max()
    radius = max(1, round(float(thickness) / 4))
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * radius + 1,) * 2)
    opened = cv2.morphologyEx(padded, cv2.MORPH_OPEN, kernel)
    contours, _ = cv2.findContours(opened, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    if len(contours) != 1 or len(contours[0]) < 5:
        return StainCandidate(bbox, rejected="не удалось выделить один эллипс")

    center, axes, rotation = cv2.fitEllipse(contours[0])
    short, long = sorted(axes)
    if short <= 0 or long <= 0 or not math.isfinite(long):
        return StainCandidate(bbox, rejected="вырожденный контур")
    if long * scale < 1:
        return StainCandidate(bbox, rejected="меньше 1 мм")

    axis_deg = tip_deg = None
    if long > 1.04 * short:
        theta = math.radians(rotation + (90 if axes[0] < axes[1] else 0))
        axis = np.array([math.cos(theta), math.sin(theta)])
        right = np.array([-up[1], up[0]])
        bearing = math.degrees(math.atan2(float(axis @ right), float(axis @ up))) % 360
        axis_deg = bearing % 180
        yy, xx = np.nonzero(padded)
        projection = (xx - center[0]) * axis[0] + (yy - center[1]) * axis[1]
        # Сравниваем только выступающие за тело пиксели. У симметричного овала
        # направление остаётся неизвестным даже при мелком шуме растра.
        cap = long / 2 + max(1.5, 0.02 * long)
        plus = np.count_nonzero(projection > cap)
        minus = np.count_nonzero(projection < -cap)
        if max(plus, minus) >= max(4, 3 * min(plus, minus)):
            tip_deg = (bearing + (180 if minus > plus else 0)) % 360
    return StainCandidate(bbox, (center[0] + x - 1, center[1] + y - 1),
                          short * scale, long * scale, axis_deg, tip_deg)


def detect_stains(image_path: str | Path, mm_per_px: float, up_px=(0, -1)) -> list[StainCandidate]:
    """Вернуть кандидатов и причины отбраковки. Снимок и записи дела не изменяются."""
    if not math.isfinite(mm_per_px) or mm_per_px <= 0:
        raise ValueError("масштаб должен быть положительным конечным числом")
    up = np.asarray(up_px, dtype=float)
    if up.shape != (2,) or not np.isfinite(up).all() or np.linalg.norm(up) == 0:
        raise ValueError("нужен ненулевой вектор вверх в плоскости снимка")
    up = up / np.linalg.norm(up)
    image = cv2.imread(str(image_path), cv2.IMREAD_COLOR)
    if image is None:
        raise ValueError(f"не удалось прочитать изображение: {image_path}")
    hsv = cv2.cvtColor(image, cv2.COLOR_BGR2HSV)
    mask = cv2.inRange(hsv, (0, 75, 35), (12, 255, 255))
    mask |= cv2.inRange(hsv, (168, 75, 35), (179, 255, 255))
    count, labels, stats, _ = cv2.connectedComponentsWithStats(mask)
    height, width = mask.shape
    candidates = []
    for label in range(1, count):
        x, y, w, h = map(int, stats[label, :4])
        bbox = (x, y, w, h)
        if x == 0 or y == 0 or x + w == width or y + h == height:
            candidate = StainCandidate(bbox, rejected="обрезано краем кадра")
        elif math.hypot(w, h) * mm_per_px < 1:
            candidate = StainCandidate(bbox, rejected="меньше 1 мм")
        else:
            component = np.uint8(labels[y:y+h, x:x+w] == label) * 255
            candidate = _measure(component, bbox, mm_per_px, up)
        candidates.append(candidate)
    return candidates
