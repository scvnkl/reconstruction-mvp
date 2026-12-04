"""Скан RoomPlan → комната дела в миллиметрах.

Мир ARKit: метры, Y вверх, начало — где стоял iPad в начале съёмки, стены под любым углом. Дело: миллиметры,
угол комнаты в (0, 0, 0), стены вдоль осей X и Z, пол на высоте 0. Шаги:

1. Главное направление стен: среднее углов стен по модулю 90° с весом длины (атан2 от суммы sin 4θ, cos 4θ).
2. Поворот на него и ещё на 0/90/180/270°: ширина не меньше глубины, вход — у нижней стены плана (z = depth).
3. Пол — по низу стен, начало — в углу охватывающего прямоугольника.
4. Контур: стены сцепляются концами в многоугольник; если он почти прямоугольник — комната прямоугольная.
5. Предметы: центр, габариты и поворот вокруг вертикали; поворот в пределах ±10° от стен обнуляется.
6. Двери и окна — тонкие ящики у ближайшей стены, лестница — ступени по высоте подъёма.

Числа только отсюда: модель ничего не меряет.
"""
from __future__ import annotations

import math
from collections import Counter
from dataclasses import dataclass

import numpy as np
from pydantic import BaseModel, Field

from backend.scan.categories import kind_of
from backend.scan.colors import object_colors
from backend.scan.package import ScanPackage, ScanSurface

SNAP_DEG = 10.0  # поворот предмета ближе к стенам — считается ровным
FLOOR_SNAP_MM = 40  # предмет, чей низ ближе к полу, стоит на полу
WALL_SNAP_MM = 60  # предмет ближе к стене — прижат к ней
CHAIN_MM = 400  # концы соседних стен ближе — это один угол
RECT_SHARE = 0.97  # контур, занимающий столько охватывающего прямоугольника, — прямоугольник
DOOR_MM = 50
WINDOW_MM = 80
STEP_RISE_MM = 175


class ImportReport(BaseModel):
    """Что получилось из скана и что проверить человеку."""

    walls: int
    doors: int
    windows: int
    openings: int
    objects: int
    furniture: int
    rectangular: bool
    frames: int
    colored: int
    check: list[str] = Field(default_factory=list, description="что проверить в комнате, по-русски")


def mat(t: list[float]) -> np.ndarray:
    """simd_float4x4 по столбцам → матрица 4×4."""
    return np.asarray(t, dtype=float).reshape(4, 4).T


def yaw_of(ax: float, az: float) -> float:
    """Угол оси x предмета, как rotation.y в three.js: +90° — ось x смотрит в −z."""
    return math.degrees(math.atan2(-az, ax))


def norm_yaw(yaw: float, w: float, d: float) -> tuple[float, float, float]:
    """Поворот к (−45°, 45°] с перестановкой ширины и глубины; близкий к стенам — к нулю."""
    while yaw > 45:
        yaw -= 90
        w, d = d, w
    while yaw <= -45:
        yaw += 90
        w, d = d, w
    if abs(yaw) <= SNAP_DEG:
        yaw = 0.0
    return yaw, w, d


@dataclass
class Frame:
    """Мир (м) → дело (мм): поворот вокруг Y на angle, затем сдвиг."""

    angle: float
    shift: np.ndarray  # мм, x y z

    def rot(self, v: np.ndarray) -> np.ndarray:
        c, s = math.cos(self.angle), math.sin(self.angle)
        x, y, z = v[..., 0], v[..., 1], v[..., 2]
        return np.stack([c * x + s * z, y, -s * x + c * z], axis=-1)

    def point(self, p: np.ndarray) -> np.ndarray:
        return self.rot(np.asarray(p, dtype=float)) * 1000.0 - self.shift


def wall_ends(w: ScanSurface) -> tuple[np.ndarray, np.ndarray, float, float]:
    m = mat(w.transform)
    c, ax = m[:3, 3], m[:3, 0]
    half = w.dimensions[0] / 2
    return c - ax * half, c + ax * half, w.dimensions[1], c[1]


def main_angle(pkg: ScanPackage) -> float:
    """Направление стен по модулю 90°, радианы, в смысле yaw_of."""
    sx = sy = 0.0
    for w in pkg.walls:
        m = mat(w.transform)
        th = math.atan2(-m[2, 0], m[0, 0])
        L = max(w.dimensions[0], 1e-3)
        sx += L * math.cos(4 * th)
        sy += L * math.sin(4 * th)
    return math.atan2(sy, sx) / 4


def choose_frame(pkg: ScanPackage) -> Frame:
    base = main_angle(pkg)
    ends = np.array([p for w in pkg.walls for p in wall_ends(w)[:2]])
    floor_y = min(c - h / 2 for *_, h, c in (wall_ends(w) for w in pkg.walls))
    if pkg.floors:
        floor_y = float(np.median([mat(f.transform)[1, 3] for f in pkg.floors]))
    doors = [mat(d.transform)[:3, 3] for d in pkg.doors]
    best: tuple[tuple, Frame] | None = None
    for k in range(4):
        # поворот мира на −(base + k·90°): стены ложатся вдоль осей
        f = Frame(angle=-(base + k * math.pi / 2), shift=np.zeros(3))
        pts = f.point(ends)
        lo, hi = pts.min(axis=0), pts.max(axis=0)
        w, d = hi[0] - lo[0], hi[2] - lo[2]
        f.shift = np.array([lo[0], floor_y * 1000.0, lo[2]])
        # дверь ближе к нижней стене плана (z = depth) — лучше; без дверей — первый подходящий поворот
        door_gap = min((d - f.point(p)[2] for p in doors), default=0.0)
        key = (0 if w >= d - 1 else 1, round(door_gap / 100), k)
        if best is None or key < best[0]:
            best = (key, f)
    assert best is not None
    return best[1]


def chain_contour(segs: list[tuple[np.ndarray, np.ndarray]]) -> list[np.ndarray] | None:
    """Стены (отрезки на плане, мм) → углы замкнутого контура или None, если стены не сцепляются."""
    if len(segs) < 3:
        return None
    order = sorted(range(len(segs)), key=lambda i: -np.linalg.norm(segs[i][1] - segs[i][0]))
    used = {order[0]}
    chain = [segs[order[0]]]
    while len(used) < len(segs):
        end = chain[-1][1]
        cand = []
        for i, (a, b) in enumerate(segs):
            if i in used:
                continue
            cand.append((np.linalg.norm(a - end), i, a, b))
            cand.append((np.linalg.norm(b - end), i, b, a))
        dist, i, a, b = min(cand, key=lambda x: x[0])
        if dist > CHAIN_MM:
            return None
        used.add(i)
        chain.append((a, b))
    if np.linalg.norm(chain[-1][1] - chain[0][0]) > CHAIN_MM:
        return None
    corners = []
    for (a1, b1), (a2, b2) in zip(chain, chain[1:] + chain[:1]):
        corners.append(intersect(a1, b1, a2, b2))
    return corners


def intersect(a1: np.ndarray, b1: np.ndarray, a2: np.ndarray, b2: np.ndarray) -> np.ndarray:
    """Пересечение прямых через два отрезка; почти параллельные — середина стыка."""
    d1, d2 = b1 - a1, b2 - a2
    den = d1[0] * d2[1] - d1[1] * d2[0]
    if abs(den) < 1e-6 * np.linalg.norm(d1) * np.linalg.norm(d2):
        return (b1 + a2) / 2
    t = ((a2[0] - a1[0]) * d2[1] - (a2[1] - a1[1]) * d2[0]) / den
    return a1 + t * d1


def area(poly: list[np.ndarray]) -> float:
    return abs(sum(p[0] * q[1] - q[0] * p[1] for p, q in zip(poly, poly[1:] + poly[:1]))) / 2


def inside(poly: list[np.ndarray], x: float, z: float) -> bool:
    hit = False
    for p, q in zip(poly, poly[1:] + poly[:1]):
        if (p[1] > z) != (q[1] > z) and x < p[0] + (z - p[1]) * (q[0] - p[0]) / (q[1] - p[1]):
            hit = not hit
    return hit


def box(cx: float, bottom: float, cz: float, w: float, h: float, d: float) -> tuple[list[float], list[float]]:
    lo = [round(cx - w / 2), round(bottom), round(cz - d / 2)]
    hi = [round(cx + w / 2), round(bottom + h), round(cz + d / 2)]
    hi = [max(h_, l_ + 1) for l_, h_ in zip(lo, hi)]
    return lo, hi


def build_case(pkg: ScanPackage, frames: dict[str, bytes], case_id: str, title: str) -> tuple[dict, ImportReport]:
    """Дело (словарь в формате case.json) и отчёт. Бросает ScanError, если скан непригоден."""
    from backend.scan.package import ScanError

    f = choose_frame(pkg)
    check: list[str] = []

    # --- стены и контур -------------------------------------------------------------------------------
    segs = []
    heights = []
    for w in pkg.walls:
        a, b, h, _ = wall_ends(w)
        pa, pb = f.point(a), f.point(b)
        segs.append((pa[[0, 2]], pb[[0, 2]]))
        heights.append(h * 1000)
    corners = chain_contour(segs)
    pts = np.array([p for s in segs for p in s])
    if corners:
        pts = np.array(corners)
    lo = pts.min(axis=0)
    # начало — в углу охватывающего прямоугольника контура
    f.shift = f.shift + np.array([lo[0], 0.0, lo[1]])
    segs = [(a - lo, b - lo) for a, b in segs]
    corners = [c - lo for c in corners] if corners else None
    pts = pts - lo
    W, D = float(pts[:, 0].max()), float(pts[:, 1].max())
    H = float(np.median(heights))
    if W < 500 or D < 500:
        raise ScanError("помещение в скане меньше 0,5 м: доснимите стены по периметру")
    rectangular = True
    floor = None
    if corners is None:
        check.append("стены не сцепились в замкнутый контур — комната взята по охватывающему прямоугольнику")
    elif area(corners) < RECT_SHARE * W * D:
        rectangular = False
        floor = [[round(float(min(max(c[0], 0), W))), round(float(min(max(c[1], 0), D)))] for c in corners]
    if rectangular:
        edges = [(np.array([0.0, 0.0]), np.array([W, 0.0])), (np.array([W, 0.0]), np.array([W, D])),
                 (np.array([W, D]), np.array([0.0, D])), (np.array([0.0, D]), np.array([0.0, 0.0]))]
        poly = [e[0] for e in edges]
    else:
        poly = [np.array(c, dtype=float) for c in floor]
        edges = list(zip(poly, poly[1:] + poly[:1]))

    furniture: list[dict] = []

    # --- предметы --------------------------------------------------------------------------------------
    colors = object_colors(pkg, frames)
    objs = []
    for o in pkg.objects:
        m = mat(o.transform)
        c = f.point(m[:3, 3])
        ax = f.rot(m[:3, 0])
        yaw = yaw_of(ax[0], ax[2])
        w, h, d = (v * 1000 for v in o.dimensions)
        yaw, w, d = norm_yaw(yaw, w, d)
        objs.append((o, c, yaw, w, h, d))
    objs.sort(key=lambda t: (t[0].category, round(t[1][0]), round(t[1][2])))
    for o, c, yaw, w, h, d in objs:
        bottom = c[1] - h / 2
        if abs(bottom) < FLOOR_SNAP_MM:
            bottom = 0.0
        cx, cz = c[0], c[2]
        if yaw == 0:
            # прижать к стене, если почти касается (только у прямоугольной комнаты: стены вдоль осей)
            if rectangular:
                for gap, axis, sign in ((cx - w / 2, 0, -1), (W - cx - w / 2, 0, 1), (cz - d / 2, 2, -1), (D - cz - d / 2, 2, 1)):
                    if abs(gap) < WALL_SNAP_MM:
                        if axis == 0:
                            cx += sign * gap
                        else:
                            cz += sign * gap
        kind = kind_of(o.category, (w, h, d))
        col = colors.get(o.id)
        base = {
            "label": kind.label,
            "scan": {"category": o.category, "confidence": o.confidence},
            **({"color": col[0]} if col else {}),
        }
        if o.category == "stairs" and yaw == 0:
            furniture += stairs(cx, bottom, cz, w, h, d, W, D, base)
            check.append("лестница: направление подъёма угадано (вверх — к ближней стене), проверьте")
            continue
        lo_, hi_ = box(cx, bottom, cz, w, h, d)
        item = {**base, "minMm": lo_, "maxMm": hi_, **({"model": kind.model} if kind.model else {})}
        if yaw:
            item["yawDeg"] = round(yaw, 1)
        furniture.append(item)
        if o.confidence == "low":
            check.append(f"{kind.label}: сканер не уверен в предмете — проверьте, есть ли он")
        if kind.model is None and o.category != "fireplace":
            check.append(f"«{o.category}»: незнакомая категория сканера — нарисован ящиком")

    # --- двери и окна ------------------------------------------------------------------------------------
    for group, model, label, thick in ((pkg.doors, "door", "дверь", DOOR_MM), (pkg.windows, "window", "окно", WINDOW_MM)):
        for s in sorted(group, key=lambda s: tuple(np.round(mat(s.transform)[:3, 3], 2))):
            m = mat(s.transform)
            c = f.point(m[:3, 3])
            w_, h_ = s.dimensions[0] * 1000, s.dimensions[1] * 1000
            p = np.array([c[0], c[2]])
            a, b = min(edges, key=lambda e: seg_dist(p, e[0], e[1]))
            t = b - a
            t = t / np.linalg.norm(t)
            n = np.array([-t[1], t[0]])
            mid = (a + b) / 2
            if not inside(poly, *(mid + n * 10)):
                n = -n
            foot = a + t * np.dot(p - a, t)
            ctr = foot + n * thick / 2
            yaw, bw, bd = norm_yaw(yaw_of(t[0], t[1]), w_, thick)
            bottom = c[1] - h_ / 2
            if model == "door" or abs(bottom) < FLOOR_SNAP_MM:
                bottom = max(bottom, 0.0) if model == "window" else 0.0
            lo_, hi_ = box(ctr[0], bottom, ctr[1], bw, h_, bd)
            item = {"label": label, "model": model, "minMm": lo_, "maxMm": hi_,
                    "scan": {"category": model, "confidence": s.confidence}}
            if yaw:
                item["yawDeg"] = round(yaw, 1)
            furniture.append(item)

    # --- ID и подписи ------------------------------------------------------------------------------------
    labels = Counter(x["label"] for x in furniture)
    seen: Counter = Counter()
    ids: Counter = Counter()
    for x in furniture:
        lab = x["label"]
        if labels[lab] > 1 and not lab.startswith("лестница"):
            seen[lab] += 1
            x["label"] = f"{lab} {seen[lab]}"
        key = x.get("model") or "box"
        ids[key] += 1
        x["id"] = f"{key}_{ids[key]:02d}"
    furniture = [{"id": x.pop("id"), **x} for x in furniture]
    # верх предметов не выше потолка
    H = max(H, max((x["maxMm"][1] for x in furniture), default=0))

    when = (pkg.capturedAt or "")[:10]
    device = pkg.device or "устройство с лидаром"
    summary = (f"Помещение снято {device}{' ' + when if when else ''}: стен {len(pkg.walls)}, дверей {len(pkg.doors)}, "
               f"окон {len(pkg.windows)}, предметов {len(pkg.objects)}. Материалы дела добавляются отдельно.")
    case = {
        "schemaVersion": 2,
        "id": case_id,
        "title": title,
        "summary": summary,
        "startClock": "00:00",
        "roomMm": {"width": round(W), "height": round(H / 10) * 10, "depth": round(D)},
        **({"floorMm": floor} if floor else {}),
        "scene": {"mode": "primitives"},
        "furniture": furniture,
    }
    if pkg.openings:
        check.append(f"проёмы без двери ({len(pkg.openings)}) на плане не рисуются")
    report = ImportReport(
        walls=len(pkg.walls), doors=len(pkg.doors), windows=len(pkg.windows), openings=len(pkg.openings),
        objects=len(pkg.objects), furniture=len(furniture), rectangular=rectangular,
        frames=len(frames), colored=sum(1 for x in furniture if "color" in x), check=check,
    )
    if not frames:
        report.check.append("в пакете нет кадров камеры — цвета мебели не определены")
    return case, report


def seg_dist(p: np.ndarray, a: np.ndarray, b: np.ndarray) -> float:
    t = b - a
    k = float(np.clip(np.dot(p - a, t) / max(np.dot(t, t), 1e-9), 0, 1))
    return float(np.linalg.norm(p - (a + t * k)))


def stairs(cx: float, bottom: float, cz: float, w: float, h: float, d: float, W: float, D: float, base: dict) -> list[dict]:
    """Ящик лестницы → ступени. Подъём — вдоль длинной стороны, вверх к ближней стене (у стены марш кончается)."""
    n = max(2, round(h / STEP_RISE_MM))
    along_x = w >= d
    if along_x:
        up = 1 if (W - (cx + w / 2)) < (cx - w / 2) else -1
        length, start = w, cx - up * w / 2
    else:
        up = 1 if (D - (cz + d / 2)) < (cz - d / 2) else -1
        length, start = d, cz - up * d / 2
    run = length / n
    out = []
    for i in range(n):
        a, b = start + up * run * i, start + up * run * (i + 1)
        lo_s, hi_s = min(a, b), max(a, b)
        top = bottom + h * (i + 1) / n
        if along_x:
            lo_, hi_ = [round(lo_s), round(bottom), round(cz - d / 2)], [round(hi_s), round(top), round(cz + d / 2)]
        else:
            lo_, hi_ = [round(cx - w / 2), round(bottom), round(lo_s)], [round(cx + w / 2), round(top), round(hi_s)]
        out.append({**base, "label": f"лестница, ступень {i + 1}", "model": "step", "minMm": lo_, "maxMm": hi_})
    return out
