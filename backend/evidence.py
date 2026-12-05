"""Метки улик: номера и на чём стоит каждая метка (задание 23).

Номера — те же, что на жёлтых табличках в сцене и на плане (web/src/scene/caseGeometry.ts, evidenceMarkers):
узоры брызг, затем предметы, затем пробы — по порядку в деле. На чём стоит метка, решает вид таблички:
на полу и на ровном верху мебели — треугольник (домик), на стене и на боковой стороне мебели — наклейка.
Интерфейс повторяет это в web/src/scene/evidenceSupport.ts; тесты сверяют обе стороны по показательным делам.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

from backend.layout import Box, edge_dist, floor_polygon
from contracts import Case

FLOOR_MM = 60.0  # метка ниже — на полу (как FLOOR_MM в Markers.tsx)
SURFACE_MM = 60.0  # метка у верха мебели — стоит на ней
WALL_MM = 60.0  # метка у стены выше пола — на стене
SIDE_MM = 30.0  # метка у боковой грани мебели — на ней, как на стене

Support = Literal["floor", "surface", "wall", "side", "air"]


@dataclass(frozen=True)
class Marker:
    number: int
    id: str
    kind: Literal["pattern", "item", "sample"]
    label: str
    pointMm: tuple[float, float, float]


def _place_center(case: Case, place_id: str) -> tuple[float, float, float] | None:
    by_id = {p.id: p for p in case.places}
    place = by_id.get(place_id)
    if place is not None and place.pointMm is not None:
        return tuple(place.pointMm)  # type: ignore[return-value]
    cur, seen = place, set()
    while cur is not None and cur.id not in seen:
        seen.add(cur.id)
        if cur.rectMm is not None:
            if cur.id != place_id:
                return None  # только грубо, по предку: в сцене такой точки нет
            x0, z0, x1, z1 = cur.rectMm
            return ((x0 + x1) / 2, 0.0, (z0 + z1) / 2)
        cur = by_id.get(cur.parentId) if cur.parentId else None
    return None


def _position(case: Case, item_id: str) -> tuple[float, float, float] | None:
    obj = case.get("objects", item_id)
    if obj is not None:
        return tuple(obj.pointMm) if obj.pointMm else None  # type: ignore[return-value]
    if case.get("places", item_id) is not None:
        return _place_center(case, item_id)
    if case.get("patterns", item_id) is not None:
        st = [s.positionMm for s in case.stains if s.patternId == item_id]
        if not st:
            return None
        return tuple(sum(p[i] for p in st) / len(st) for i in range(3))  # type: ignore[return-value]
    sample = case.get("samples", item_id)
    if sample is not None:
        at = _position(case, sample.objectId) if sample.objectId else None
        return at or (_place_center(case, sample.placeId) if sample.placeId else None)
    return None


def evidence_markers(case: Case) -> list[Marker]:
    out: list[Marker] = []

    def push(item_id: str, kind: str, label: str) -> None:
        p = _position(case, item_id)
        if p is not None:
            out.append(Marker(len(out) + 1, item_id, kind, label, p))  # type: ignore[arg-type]

    for p in case.patterns:
        push(p.id, "pattern", p.label)
    for o in case.objects:
        if o.kind == "item":
            push(o.id, "item", o.label)
    for s in case.samples:
        push(s.id, "sample", s.label)
    return out


def marker_support(case: Case, point: tuple[float, float, float] | list[float]) -> tuple[Support, str | None]:
    """На чём метка: floor, surface (верх мебели, id), wall, side (бок мебели, id) или air (в воздухе: узор брызг
    посреди комнаты по средней точке пятен). Порядок: пол, верх мебели, стена, бок мебели."""
    x, y, z = (float(v) for v in point)
    if y <= FLOOR_MM:
        return "floor", None
    best: tuple[float, str] | None = None
    for f in case.furniture:
        if f.model in ("door", "window"):
            continue
        b = Box.of(f)
        if b.covers(x, z) and abs(y - b.y1) <= SURFACE_MM and (best is None or b.y1 > best[0]):
            best = (b.y1, f.id)
    if best is not None:
        return "surface", best[1]
    if edge_dist(floor_polygon(case), x, z) <= WALL_MM:
        return "wall", None
    for f in case.furniture:
        b = Box.of(f)
        if b.y0 - SIDE_MM <= y <= b.y1 + SIDE_MM and b.covers(x, z, SIDE_MM) and not b.covers(x, z, -SIDE_MM):
            return "side", f.id
    return "air", None


def marker_shape(support: Support) -> Literal["tent", "sticker"]:
    """Вид таблички: на полу и на опоре — треугольник (домик), на вертикальной поверхности — наклейка."""
    return "sticker" if support in ("wall", "side") else "tent"
