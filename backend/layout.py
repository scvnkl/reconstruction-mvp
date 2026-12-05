"""Расстановка мебели своего дела с проверкой физики (задание 23).

Скан iPad может поставить предмет чуть не туда, а эксперту бывает нужно переставить мебель: вернуть стул,
который сдвинули до осмотра, развернуть стол. Сервер принимает перестановку, только если она физически возможна:

- предмет целиком на полу комнаты: не в стене и не за ней (Г-образный контур тоже учитывается);
- не проходит сквозь другую мебель (касаться можно: допуск 5 мм);
- стоит на полу, на другой мебели (центр над её верхом) или висит на стене (навесные шкафы, полки, телевизор);
- не выше потолка;
- что стоит на предмете, переезжает вместе с ним; что съехало с опоры — падает на то, что ниже.

Дверь и окно — часть стены, их не двигают. Числа и проверки — только здесь, интерфейс повторяет их для подсказки
(web/src/scene/layout.ts), но решение за сервером.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, replace
from typing import Any

from contracts import Case, Furniture, FurniturePatch

TOL = 5.0  # мм: касание — не пересечение; точка на стене — ещё в комнате
FLOOR_SNAP = 40.0  # мм: низ ближе к полу или к верху опоры — стоит на нём (как при импорте скана)
WALL_SNAP = 60.0  # мм: задняя стенка ближе к стене — висит на ней
WALL_ANGLE = 10.0  # градусы: насколько сторона может быть не параллельна стене, чтобы висеть на ней
DOOR_SWING = 700.0  # мм: полоса перед дверью, куда она открывается
EDGE_STEP = 50.0  # мм: шаг проверки сторон предмета на контуре пола

FIXED = {"door", "window"}
# Верх — ровная опора: на ней может стоять другой предмет
CARRIERS = {"desk", "table", "bed", "cabinet", "shelf", "bench", "appliance", "device", "step", "landing", "fume_hood"}
# Может висеть на стене без опоры снизу
WALL_MOUNT = {"cabinet", "shelf", "tv", "device"}
# Стул задвигают под стол: сиденье (доля высоты SEAT) ниже столешницы
TUCK = {"chair"}
TUCK_UNDER = {"table", "desk"}
SEAT = 0.55

MODEL_RU = {
    "desk": "стол", "table": "стол", "chair": "стул", "bed": "кровать", "sofa": "диван", "cabinet": "шкаф", "shelf": "полка",
    "appliance": "бытовая техника", "tv": "телевизор", "bench": "скамья", "device": "прибор", "door": "дверь", "window": "окно",
}


class LayoutError(ValueError):
    """Перестановка физически невозможна: объяснение по-русски для 422."""


@dataclass(frozen=True)
class Box:
    """Ящик мебели: центр на плане, полуширина и полуглубина до поворота, низ и верх, поворот (как rotation.y)."""

    id: str
    label: str
    model: str | None
    cx: float
    cz: float
    hw: float
    hd: float
    y0: float
    y1: float
    yaw: float = 0.0

    @staticmethod
    def of(f: Furniture) -> "Box":
        return Box(f.id, f.label, f.model, (f.minMm[0] + f.maxMm[0]) / 2, (f.minMm[2] + f.maxMm[2]) / 2,
                   (f.maxMm[0] - f.minMm[0]) / 2, (f.maxMm[2] - f.minMm[2]) / 2, f.minMm[1], f.maxMm[1], f.yawDeg)

    @property
    def height(self) -> float:
        return self.y1 - self.y0

    def axes(self) -> tuple[tuple[float, float], tuple[float, float]]:
        """Свои оси x и z на плане. Поворот как в three.js: x' = c·x + s·z, z' = −s·x + c·z."""
        a = math.radians(self.yaw)
        c, s = math.cos(a), math.sin(a)
        return (c, -s), (s, c)

    def corners(self) -> list[tuple[float, float]]:
        (ux, uz), (vx, vz) = self.axes()
        return [(self.cx + ux * a * self.hw + vx * b * self.hd, self.cz + uz * a * self.hw + vz * b * self.hd)
                for a, b in ((-1, -1), (1, -1), (1, 1), (-1, 1))]

    def local(self, x: float, z: float) -> tuple[float, float]:
        (ux, uz), (vx, vz) = self.axes()
        dx, dz = x - self.cx, z - self.cz
        return dx * ux + dz * uz, dx * vx + dz * vz

    def covers(self, x: float, z: float, pad: float = 0.0) -> bool:
        lx, lz = self.local(x, z)
        return abs(lx) <= self.hw + pad and abs(lz) <= self.hd + pad

    def moved(self, cx: float, cz: float, y0: float, yaw: float) -> "Box":
        return replace(self, cx=cx, cz=cz, y0=y0, y1=y0 + self.height, yaw=norm_yaw(yaw))

    def pose(self) -> dict[str, Any]:
        """Поля minMm, maxMm, yawDeg для case.json: миллиметры целые, градусы до десятых."""
        return {
            "minMm": [round(self.cx - self.hw), round(self.y0), round(self.cz - self.hd)],
            "maxMm": [round(self.cx + self.hw), round(self.y1), round(self.cz + self.hd)],
            "yawDeg": round(self.yaw, 1),
        }


def norm_yaw(yaw: float) -> float:
    yaw = math.fmod(yaw, 360.0)
    if yaw > 180:
        yaw -= 360
    if yaw < -180:
        yaw += 360
    return 0.0 if abs(yaw) < 1e-9 else yaw


def floor_polygon(case: Case) -> list[tuple[float, float]]:
    if case.floorMm:
        return [(float(x), float(z)) for x, z in case.floorMm]
    W, D = case.roomMm.width, case.roomMm.depth
    return [(0.0, 0.0), (W, 0.0), (W, D), (0.0, D)]


def walls(poly: list[tuple[float, float]]) -> list[tuple[tuple[float, float], tuple[float, float]]]:
    return list(zip(poly, poly[1:] + poly[:1]))


def inside(poly: list[tuple[float, float]], x: float, z: float) -> bool:
    hit = False
    for (px, pz), (qx, qz) in walls(poly):
        if (pz > z) != (qz > z) and x < px + (z - pz) * (qx - px) / (qz - pz):
            hit = not hit
    return hit


def seg_dist(x: float, z: float, a: tuple[float, float], b: tuple[float, float]) -> float:
    tx, tz = b[0] - a[0], b[1] - a[1]
    k = max(0.0, min(1.0, ((x - a[0]) * tx + (z - a[1]) * tz) / max(tx * tx + tz * tz, 1e-9)))
    return math.hypot(x - a[0] - tx * k, z - a[1] - tz * k)


def edge_dist(poly: list[tuple[float, float]], x: float, z: float) -> float:
    return min(seg_dist(x, z, a, b) for a, b in walls(poly))


def on_floor(poly: list[tuple[float, float]], x: float, z: float, tol: float = TOL) -> bool:
    return inside(poly, x, z) or edge_dist(poly, x, z) <= tol


# --- проверки ---------------------------------------------------------------------------------------------


def outside_room(case: Case, box: Box) -> float:
    """На сколько мм предмет заходит за контур пола (0 — целиком в комнате). Стороны проверяются с шагом 5 см,
    вершины контура (угол Г-образной комнаты) не должны оказаться внутри предмета."""
    poly = floor_polygon(case)
    pts = box.corners()
    worst = 0.0
    for (ax, az), (bx, bz) in zip(pts, pts[1:] + pts[:1]):
        n = max(1, math.ceil(math.hypot(bx - ax, bz - az) / EDGE_STEP))
        for i in range(n):
            x, z = ax + (bx - ax) * i / n, az + (bz - az) * i / n
            if not inside(poly, x, z):
                worst = max(worst, edge_dist(poly, x, z))
    for vx, vz in poly:
        if box.covers(vx, vz, -TOL):
            lx, lz = box.local(vx, vz)
            worst = max(worst, min(box.hw - abs(lx), box.hd - abs(lz)))
    return worst


def overlap_xz(a: Box, b: Box) -> float:
    """Глубина взаимного проникновения на плане по теореме о разделяющей оси (0 — не пересекаются)."""
    best = math.inf
    pa, pb = a.corners(), b.corners()
    for axis in (*a.axes(), *b.axes()):
        ra = [x * axis[0] + z * axis[1] for x, z in pa]
        rb = [x * axis[0] + z * axis[1] for x, z in pb]
        depth = min(max(ra), max(rb)) - max(min(ra), min(rb))
        if depth <= 0:
            return 0.0
        best = min(best, depth)
    return best


def overlap(a: Box, b: Box) -> float:
    """Проникновение двух ящиков в мм: меньшее из глубины на плане и по высоте."""
    dy = min(a.y1, b.y1) - max(a.y0, b.y0)
    if dy <= 0:
        return 0.0
    return min(overlap_xz(a, b), dy)


def wall_contact(case: Case, box: Box) -> tuple[float, float, float, float] | None:
    """Ближайшая стена, к которой предмет прилегает стороной: (зазор мм, сдвиг x, сдвиг z, поворот до параллели).
    Сдвиг и поворот прижимают предмет к стене вплотную. None — ни одна сторона не параллельна близкой стене."""
    best = None
    poly = floor_polygon(case)
    for (ax, az), (bx, bz) in walls(poly):
        L = math.hypot(bx - ax, bz - az)
        if L < 1:
            continue
        tx, tz = (bx - ax) / L, (bz - az) / L
        nx, nz = -tz, tx  # нормаль внутрь — проверим знаком по центру
        if (box.cx - ax) * nx + (box.cz - az) * nz < 0:
            nx, nz = -nx, -nz
        dist_c = (box.cx - ax) * nx + (box.cz - az) * nz
        along = (box.cx - ax) * tx + (box.cz - az) * tz
        if along < -WALL_SNAP or along > L + WALL_SNAP:
            continue
        wall_deg = math.degrees(math.atan2(-tz, tx))  # yaw, при котором своя ось x идёт вдоль стены
        turn = norm_yaw(wall_deg - box.yaw)
        turn = (turn + 45) % 90 - 45  # до ближайшей параллели сторон
        if abs(turn) > WALL_ANGLE:
            continue
        fitted = replace(box, yaw=norm_yaw(box.yaw + turn))
        reach = max((fitted.cx - x) * nx + (fitted.cz - z) * nz for x, z in fitted.corners())
        gap = dist_c - reach
        if gap > WALL_SNAP or gap < -WALL_SNAP:
            continue
        if best is None or abs(gap) < abs(best[0]):
            best = (gap, -nx * gap, -nz * gap, turn)
    return best


def _support_under(case: Case, box: Box, exclude: set[str], below: float) -> tuple[str, float]:
    """Самая высокая опора под центром предмета не выше below: (id или floor, высота верха)."""
    best: tuple[str, float] = ("floor", 0.0)
    for f in case.furniture:
        if f.id in exclude or f.model not in CARRIERS:
            continue
        o = Box.of(f)
        if o.y1 <= below + FLOOR_SNAP and o.covers(box.cx, box.cz) and o.y1 > best[1]:
            best = (f.id, o.y1)
    return best


def rests_on(case: Case, box: Box, exclude: set[str] | None = None) -> str | None:
    """На чём стоит ящик в обстановке дела: floor, id мебели, wall или None (висит в воздухе)."""
    exclude = (exclude or set()) | {box.id}
    if box.y0 <= FLOOR_SNAP:
        return "floor"
    for f in case.furniture:
        if f.id in exclude or f.model not in CARRIERS:
            continue
        o = Box.of(f)
        if abs(box.y0 - o.y1) <= FLOOR_SNAP and o.covers(box.cx, box.cz):
            return f.id
    if box.model in WALL_MOUNT and wall_contact(case, box) is not None:
        return "wall"
    return None


def dependents(case: Case, fid: str) -> list[str]:
    """Что стоит на предмете, и что стоит на них: переезжает вместе с ним."""
    out: list[str] = []
    todo = [fid]
    while todo:
        base = todo.pop()
        for f in case.furniture:
            if f.id != fid and f.id not in out and f.model not in FIXED and rests_on(case, Box.of(f)) == base:
                out.append(f.id)
                todo.append(f.id)
    return out


def _name(case: Case, fid: str) -> str:
    if fid == "floor":
        return "пол"
    if fid == "wall":
        return "стена"
    f = case.get("furniture", fid)
    return f"«{f.label}»" if f else fid


def _rigid(box: Box, old: Box, new: Box) -> Box:
    """Перенести ящик вместе с опорой: тот же поворот вокруг центра опоры, тот же сдвиг."""
    turn = math.radians(new.yaw - old.yaw)
    c, s = math.cos(turn), math.sin(turn)
    dx, dz = box.cx - old.cx, box.cz - old.cz
    return box.moved(new.cx + c * dx + s * dz, new.cz - s * dx + c * dz, box.y0 + new.y0 - old.y0, box.yaw + new.yaw - old.yaw)


def tucked(a: Box, b: Box) -> bool:
    """Стул задвинут под стол: ящики пересекаются, но сиденье ниже столешницы. Так стоят стулья в любом скане."""
    for x, y in ((a, b), (b, a)):
        if x.model in TUCK and y.model in TUCK_UNDER and x.y0 <= FLOOR_SNAP and x.y0 + SEAT * x.height <= y.y1 - 30:
            return True
    return False


def check_box(case: Case, box: Box, ignore: set[str], old: Box | None = None) -> None:
    """Предмет в комнате, ниже потолка и не проходит сквозь другую мебель. Если скан уже поставил предмет
    чуть в стену или в соседа (old), правка не должна сделать хуже: пересечение не больше, чем было."""
    H = case.roomMm.height
    if box.y1 > H + TOL:
        raise LayoutError(f"{_name(case, box.id)} не помещается по высоте: верх на {box.y1:.0f} мм, потолок — {H:.0f} мм")
    out = outside_room(case, box)
    if out > TOL and (old is None or out > outside_room(case, old) + TOL):
        raise LayoutError(f"{_name(case, box.id)} заходит в стену на {out:.0f} мм: предмет должен стоять целиком в комнате")
    for f in case.furniture:
        if f.id in ignore or f.model in FIXED:
            continue
        other = Box.of(f)
        depth = overlap(box, other)
        if depth <= TOL or tucked(box, other):
            continue
        if old is not None and depth <= overlap(old, other) + TOL:
            continue
        raise LayoutError(f"{_name(case, box.id)} упирается в «{f.label}»: пересечение {depth:.0f} мм. "
                          "Предметы не проходят друг сквозь друга")


def blocked_doors(case: Case, box: Box) -> list[str]:
    """Двери, перед которыми встал предмет: в полосе DOOR_SWING мм от двери в комнату."""
    out = []
    for f in case.furniture:
        if f.model != "door":
            continue
        d = Box.of(f)
        swing = replace(d, hd=d.hd + DOOR_SWING) if d.hd <= d.hw else replace(d, hw=d.hw + DOOR_SWING)
        if overlap_xz(box, swing) > TOL and box.y0 < d.y1:
            out.append(f.label)
    return out


def place(case: Case, fid: str, patch: FurniturePatch) -> tuple[dict[str, Box], str, list[str]]:
    """Новая расстановка: {id: ящик} для предмета и всего, что на нём стоит; на чём он стоит; заметки.
    Невозможная перестановка — LayoutError с объяснением."""
    f = case.get("furniture", fid)
    if f is None:
        raise KeyError(fid)
    if f.model in FIXED:
        raise LayoutError(f"«{f.label}» — часть стены: дверь и окно стоят так, как их снял сканер, и не переставляются")
    old = Box.of(f)
    deps = dependents(case, fid)
    moving = {fid, *deps}
    notes: list[str] = []
    before = rests_on(case, old)

    if patch.reset:
        if f.scanPose is None:
            raise LayoutError(f"«{f.label}» стоит как в скане: возвращать нечего")
        sp = f.scanPose
        new = Box.of(f.model_copy(update={"minMm": sp.minMm, "maxMm": sp.maxMm, "yawDeg": sp.yawDeg}))
        support = rests_on(case, new, moving) or "floor"
    else:
        cx, cz = patch.centerMm if patch.centerMm is not None else (old.cx, old.cz)
        yaw = patch.yawDeg if patch.yawDeg is not None else old.yaw
        on = patch.onId
        new = old.moved(cx, cz, old.y0, yaw)
        if on == "floor":
            new, support = new.moved(new.cx, new.cz, 0.0, new.yaw), "floor"
        elif on == "wall" or (on is None and before == "wall"):
            if f.model not in WALL_MOUNT:
                raise LayoutError(f"«{f.label}» не вешают на стену: так держатся шкафы, полки, телевизор и приборы")
            hit = wall_contact(case, new)
            if hit is None:
                raise LayoutError(f"«{f.label}» висит на стене, а здесь стены рядом нет: придвиньте предмет задней стороной "
                                  f"к стене (ближе {WALL_SNAP:.0f} мм) или поставьте на пол")
            gap, sx, sz, turn = hit
            new = new.moved(new.cx + sx, new.cz + sz, new.y0, new.yaw + turn)
            support = "wall" if new.y0 > FLOOR_SNAP else "floor"
        elif on is not None:
            base = case.get("furniture", on)
            if base is None:
                raise LayoutError(f"опоры {on} нет в деле")
            if on in moving:
                raise LayoutError(f"«{f.label}» нельзя поставить на «{base.label}»: «{base.label}» стоит на нём самом")
            if base.model not in CARRIERS:
                raise LayoutError(f"на «{base.label}» нельзя поставить предмет: у него нет ровного верха")
            b = Box.of(base)
            if patch.centerMm is None:
                new = new.moved(b.cx, b.cz, new.y0, new.yaw)
            if not b.covers(new.cx, new.cz):
                raise LayoutError(f"центр «{f.label}» не над «{base.label}»: предмет упадёт. Сдвиньте его так, "
                                  "чтобы центр был над опорой")
            new, support = new.moved(new.cx, new.cz, b.y1, new.yaw), on
        elif before == "floor":
            new, support = new.moved(new.cx, new.cz, 0.0, new.yaw), "floor"
        else:
            base_id = before if before not in (None, "wall") else None
            base = case.get("furniture", base_id) if base_id else None
            if base is not None and Box.of(base).covers(new.cx, new.cz):
                new, support = new.moved(new.cx, new.cz, Box.of(base).y1, new.yaw), base.id
            else:
                support, top = _support_under(case, new, moving, old.y0)
                new = new.moved(new.cx, new.cz, top, new.yaw)
                was = f"с {_name(case, base.id)}" if base is not None else f"с высоты {old.y0:.0f} мм"
                notes.append(f"под центром «{f.label}» больше нет опоры: предмет упадёт {was} на {_name(case, support)}")
                if base is None:
                    notes[-1] = f"по скану «{f.label}» в воздухе на высоте {old.y0:.0f} мм: теперь стоит на {_name(case, support)}"

    out = {fid: new}
    for did in deps:
        out[did] = _rigid(Box.of(case.get("furniture", did)), old, new)
    for bid, b in out.items():
        check_box(case, b, moving, Box.of(case.get("furniture", bid)) if not patch.reset else None)
    doors = blocked_doors(case, new)
    if doors:
        notes.append("загораживает " + ", ".join(f"«{d}»" for d in doors) + ": дверь не откроется полностью")
    if deps:
        notes.append(f"вместе с «{f.label}» переехали " + ", ".join(_name(case, d) for d in deps))
    return out, support, notes


def apply(raw: dict[str, Any], boxes: dict[str, Box], reset_id: str | None = None) -> None:
    """Записать новые положения в case.json; при первой правке запомнить положение из скана (scanPose)."""
    for item in raw.get("furniture", []):
        box = boxes.get(item.get("id"))
        if box is None:
            continue
        if "scanPose" not in item:
            item["scanPose"] = {"minMm": item["minMm"], "maxMm": item["maxMm"], "yawDeg": item.get("yawDeg", 0)}
        pose = box.pose()
        item["minMm"], item["maxMm"] = pose["minMm"], pose["maxMm"]
        if pose["yawDeg"]:
            item["yawDeg"] = pose["yawDeg"]
        else:
            item.pop("yawDeg", None)
        sp = item["scanPose"]
        if item["minMm"] == sp["minMm"] and item["maxMm"] == sp["maxMm"] and item.get("yawDeg", 0) == sp.get("yawDeg", 0):
            item.pop("scanPose")
        elif item.get("id") == reset_id:
            item["minMm"], item["maxMm"] = sp["minMm"], sp["maxMm"]
            if sp.get("yawDeg"):
                item["yawDeg"] = sp["yawDeg"]
            else:
                item.pop("yawDeg", None)
            item.pop("scanPose")
