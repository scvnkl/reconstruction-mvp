"""Сценарий событий с предметами: подвинули, бросили, опрокинули (задание 23).

Эксперт (а в следующей версии — модель ИИ) описывает, что происходило с вещами: «стул отодвинули к окну», «кружку
бросили от двери», «шкаф опрокинули вперёд». Сервер превращает это в движение для сцены и проверяет физику:

- move — предмет передвинули: путь не проходит сквозь мебель и стены, хватает ли силы одного человека сдвинуть
  его по полу (трение × вес против 400 Н, как при волочении тела в backend/experts/physics.py);
- throw — бросили: баллистика из точки броска в цель с наименьшей нужной скоростью, потолок, мебель на пути,
  может ли человек бросить предмет такой массы так быстро;
- topple — опрокинули: поворот ящика вокруг нижнего ребра под силой тяжести (physics.swing), сила толчка,
  упрётся ли он во что-нибудь, не долетев до пола.

Шаги идут по atS: каждый следующий видит обстановку после предыдущего. Дело не меняется: это версия событий.
Модели упрощённые и детерминированные: порядок величин, а не экспертиза. Внутри СИ, наружу мм, с, Н, кг.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, replace
from typing import Any

from backend.experts.physics import DRAG_FORCE_MAX, G, swing
from backend.layout import (
    CARRIERS, FIXED, FLOOR_SNAP, TOL, Box, floor_polygon, norm_yaw, on_floor, outside_room, overlap, rests_on, tucked,
)
from contracts import Case, CaseState, Scenario, ScenarioStep, SceneBrief, SimCheck, SimPose, SimStep, SimulationResult
from contracts.models import BriefItem

DT = 0.05  # шаг траектории для сцены, с
FLIGHT_DT = 0.01  # шаг проверки полёта, с
HAND_MM = 1400.0  # рука взрослого при броске
LIFT_MM = 1200.0  # бросок с места предмета: подняли до груди
PUSH_SPEED = 0.6  # м/с: мебель двигают спокойно
CARRY_SPEED = 1.0  # м/с: вещь переносят в руке
GRIP_S = 0.5  # взяться за предмет
FURNITURE_MU = 0.35  # мебель на ножках по полу
PUSH_HEIGHT = 1.2  # м: где человек толкает высокий предмет
THROW_ENERGY = 150.0  # Дж: столько взрослый передаёт тяжёлому предмету одним броском
ARM_SPEED = 25.0  # м/с: быстрее рука не разгоняет даже лёгкую вещь
THROWABLE_KG = 30.0
SPIN_DEG_S = 540.0  # кувыркание брошенной вещи (только вид)

# Плотность «по габаритам» (кг на м³ ящика): мебель — в основном воздух. Масса = плотность × объём, 1…250 кг.
DENSITY = {
    "chair": 30, "table": 35, "desk": 45, "bed": 40, "sofa": 45, "cabinet": 50, "shelf": 40, "bench": 35, "appliance": 100,
    "tv": 140, "device": 150, "toilet": 150, "bathtub": 60, "sink": 80, "ladder": 25, "step": 600, "landing": 600,
}
ITEM = {  # предмет-метка: габариты (ш, в, г) мм и масса кг
    "mug": ((90, 100, 90), 0.3), "phone": ((75, 10, 150), 0.2), "glasses": ((140, 40, 50), 0.05),
    "bag": ((350, 300, 150), 2.0), "briefcase": ((450, 330, 110), 3.0), "box": ((400, 300, 300), 4.0),
    "stand": ((300, 1200, 300), 3.0), "ladder": ((450, 1500, 120), 8.0),
}
ITEM_DEFAULT = ((120, 60, 120), 0.5)

KIND_RU = {"move": "передвинули", "throw": "бросили", "topple": "опрокинули"}


class ScenarioError(ValueError):
    """Сценарий нельзя рассчитать: неизвестный предмет, цель вне комнаты. Текст по-русски для 422."""


def n(x: float, digits: int = 1) -> str:
    s = f"{x:.{digits}f}".replace(".", ",")
    return s.rstrip("0").rstrip(",") if "," in s else s


@dataclass(frozen=True)
class Thing:
    """Предмет сценария: ящик, масса, мебель это или вещь."""

    box: Box
    kg: float
    kind: str  # furniture | item
    known_mass: bool = True


def mass_of(f_model: str | None, box: Box) -> float:
    vol = (2 * box.hw / 1000) * (box.height / 1000) * (2 * box.hd / 1000)
    return max(1.0, min(250.0, DENSITY.get(f_model or "", 50) * vol))


def things(case: Case) -> dict[str, Thing]:
    out: dict[str, Thing] = {}
    for f in case.furniture:
        if f.model in FIXED:
            continue
        b = Box.of(f)
        out[f.id] = Thing(b, round(mass_of(f.model, b), 1), "furniture")
    for o in case.objects:
        if o.kind != "item" or o.pointMm is None:
            continue
        (w, h, d), kg = ITEM.get(o.model or "", ITEM_DEFAULT)
        x, y, z = o.pointMm
        out[o.id] = Thing(Box(o.id, o.label, o.model, x, z, w / 2, d / 2, y, y + h), kg, "item", o.model in ITEM)
    return out


def _label(case: Case, obj_id: str) -> str:
    hit = case.index().get(obj_id)
    return getattr(hit[1], "label", obj_id) if hit else obj_id


def _q(case: Case, ref: str) -> str:
    """«подпись» для текста: опора, мебель, стена или пол."""
    return {"floor": "полом", "wall": "стеной"}.get(ref) or f"«{_label(case, ref)}»"


def anchor(case: Case, world: dict[str, Thing], ref: str) -> tuple[float, float, float] | None:
    """Точка ссылки (x, высота, z): мебель — центр верха, вещь — где лежит, проём — его якорь, место — центр."""
    if ref in world:
        b = world[ref].box
        return (b.cx, b.y1 if world[ref].kind == "furniture" else b.y0, b.cz)
    f = case.get("furniture", ref)
    if f is not None:
        b = Box.of(f)
        return (b.cx, 0.0, b.cz)
    o = case.get("objects", ref)
    if o is not None and o.pointMm is not None:
        return tuple(o.pointMm)  # type: ignore[return-value]
    op = case.get("openings", ref)
    if op is not None and op.anchorMm is not None:
        return tuple(op.anchorMm)  # type: ignore[return-value]
    p = case.get("places", ref)
    if p is not None:
        if p.pointMm is not None:
            return tuple(p.pointMm)  # type: ignore[return-value]
        if p.rectMm is not None:
            x0, z0, x1, z1 = p.rectMm
            return ((x0 + x1) / 2, 0.0, (z0 + z1) / 2)
    return None


# --- проверка сценария (и будущего ответа ИИ) -----------------------------------------------------------------


def validate_scenario(case: Case, scenario: Scenario) -> list[str]:
    """Ошибки сценария по-русски: ссылки на то, чего нет в деле, точки вне комнаты, человек не человек."""
    errors: list[str] = []
    world = things(case)
    poly = floor_polygon(case)
    H = case.roomMm.height
    for s in scenario.steps:
        where = f"шаг {s.id}"
        f = case.get("furniture", s.objectId)
        if f is not None and f.model in FIXED:
            errors.append(f"{where}: «{f.label}» — часть стены, его не двигают")
        elif s.objectId not in world:
            errors.append(f"{where}: предмета {s.objectId} нет в деле (нужна мебель или метка улики с точкой)")
        for ref in (s.toId, s.fromId):
            if ref is not None and anchor(case, world, ref) is None:
                errors.append(f"{where}: ссылки {ref} нет в деле или у неё нет точки")
        if s.toId is not None and s.toId == s.objectId and s.kind != "topple":
            errors.append(f"{where}: цель совпадает с самим предметом")
        if s.toMm is not None and not on_floor(poly, s.toMm[0], s.toMm[1]):
            errors.append(f"{where}: цель ({s.toMm[0]:.0f}, {s.toMm[1]:.0f}) мм вне комнаты")
        if s.fromMm is not None:
            x, y, z = s.fromMm
            if not on_floor(poly, x, z) or not 0 <= y <= H:
                errors.append(f"{where}: точка броска ({x:.0f}, {y:.0f}, {z:.0f}) мм вне комнаты")
        if s.fromMm is not None or s.fromId is not None:
            if s.kind != "throw":
                errors.append(f"{where}: «откуда» задаётся только у броска")
        if s.byId is not None:
            who = case.get("objects", s.byId)
            if who is None or who.kind != "person":
                errors.append(f"{where}: {s.byId} — не человек этого дела")
        if case.durationS is not None and s.atS > case.durationS:
            errors.append(f"{where}: начало {s.atS:.0f} с позже конца сцены ({case.durationS} с)")
    return errors


def ai_scenario(case: Case, raw: dict[str, Any]) -> tuple[Scenario | None, list[str]]:
    """Вход для следующей версии: сценарий, который предложила модель. Всегда origin=ai и status=proposed;
    ошибки ссылок — списком, такой сценарий в дело не попадает."""
    data = {**raw, "origin": "ai", "status": "proposed"}
    try:
        scenario = Scenario.model_validate(data)
    except Exception as e:  # noqa: BLE001 — ответ модели может быть любым
        return None, [f"сценарий не прошёл проверку формата: {e}"]
    errors = validate_scenario(case, scenario)
    return (None, errors) if errors else (scenario, [])


# --- расчёт ---------------------------------------------------------------------------------------------------


def _verdict(checks: list[SimCheck]) -> str:
    if any(c.status == "contradicted" for c in checks):
        return "inconsistent"
    if any(c.status == "unknown" for c in checks):
        return "gaps"
    return "consistent"


def _pose(t: float, b: Box, pitch: float = 0.0, roll: float = 0.0, cy: float | None = None) -> SimPose:
    return SimPose(t=round(t, 3), centerMm=[round(b.cx, 1), round(cy if cy is not None else (b.y0 + b.y1) / 2, 1), round(b.cz, 1)],
                   yawDeg=round(b.yaw, 1), pitchDeg=round(pitch, 1), rollDeg=round(roll, 1))


def _top_under(world: dict[str, Thing], x: float, z: float, exclude: set[str], below: float = math.inf) -> tuple[str, float]:
    """Самая высокая опора под точкой (верх мебели с ровным верхом, не выше below) или пол."""
    best = ("floor", 0.0)
    for tid, th in world.items():
        if tid in exclude or th.kind != "furniture" or th.box.model not in CARRIERS:
            continue
        b = th.box
        if b.covers(x, z) and b.y1 <= below + FLOOR_SNAP and b.y1 > best[1]:
            best = (tid, b.y1)
    return best


def _hits(case: Case, world: dict[str, Thing], box: Box, ignore: set[str]) -> tuple[str | None, float]:
    """Во что упирается ящик: ('wall', мм), (id мебели, мм) или (None, 0). Стул под столом — не упирается."""
    out = outside_room(case, box)
    if out > TOL:
        return "wall", out
    for tid, th in world.items():
        if tid in ignore or th.kind != "furniture":
            continue
        depth = overlap(box, th.box)
        if depth > TOL and not tucked(box, th.box):
            return tid, depth
    return None, 0.0


def _touching(world: dict[str, Thing], box: Box, ignore: set[str]) -> set[str]:
    """С чем ящик уже пересекается в начале шага (неточность скана): из такого положения его можно вытащить."""
    return {tid for tid, th in world.items() if tid not in ignore and th.kind == "furniture" and overlap(box, th.box) > TOL}


def _force_check(force: float, what: str) -> SimCheck:
    nums = {"forceN": round(force), "limitN": DRAG_FORCE_MAX}
    if force <= DRAG_FORCE_MAX:
        return SimCheck(id="force", label="Сила", status="supported", numbers=nums,
                        reason=f"{what}: нужно около {force:.0f} Н — под силу одному взрослому (до {DRAG_FORCE_MAX:.0f} Н)")
    if force <= 2 * DRAG_FORCE_MAX:
        return SimCheck(id="force", label="Сила", status="unknown", numbers=nums,
                        reason=f"{what}: нужно около {force:.0f} Н — одному тяжело, вдвоём под силу")
    return SimCheck(id="force", label="Сила", status="contradicted", numbers=nums,
                    reason=f"{what}: нужно около {force:.0f} Н — больше, чем у двоих взрослых ({2 * DRAG_FORCE_MAX:.0f} Н)")


def _target(case: Case, world: dict[str, Thing], s: ScenarioStep) -> tuple[float, float]:
    if s.toMm is not None:
        return float(s.toMm[0]), float(s.toMm[1])
    p = anchor(case, world, s.toId or "")
    if p is None:
        raise ScenarioError(f"шаг {s.id}: цели {s.toId} нет в деле")
    return p[0], p[2]


def _move(case: Case, world: dict[str, Thing], s: ScenarioStep, th: Thing) -> tuple[SimStep, dict[str, Box]]:
    b0 = th.box
    tx, tz = _target(case, world, s)
    yaw1 = s.yawDeg if s.yawDeg is not None else b0.yaw
    riders = dependents_in(world, s.objectId) if th.kind == "furniture" else []
    ignore = {s.objectId, *riders}
    ignore |= _touching(world, b0, ignore)
    checks: list[SimCheck] = []
    notes: list[str] = []
    dist = math.hypot(tx - b0.cx, tz - b0.cz)
    steps = max(1, math.ceil(dist / 50))
    turn = norm_yaw(yaw1 - b0.yaw)
    end = b0
    blocked: tuple[str | None, float] = (None, 0.0)
    if th.kind == "furniture":
        on = _top_under(world, b0.cx, b0.cz, ignore, b0.y0)[0] if b0.y0 > FLOOR_SNAP else "floor"
        for i in range(1, steps + 1):
            k = i / steps
            cand = b0.moved(b0.cx + (tx - b0.cx) * k, b0.cz + (tz - b0.cz) * k, b0.y0, b0.yaw + turn * k)
            blocked = _hits(case, world, cand, ignore)
            if blocked[0] is not None:
                break
            end = cand
        support, top = (on, b0.y0) if on == "floor" or world[on].box.covers(end.cx, end.cz) else _top_under(world, end.cx, end.cz, ignore, b0.y0)
        if top != end.y0:
            notes.append(f"съедет с опоры и упадёт на {_label(case, support) if support != 'floor' else 'пол'}")
            end = end.moved(end.cx, end.cz, top, end.yaw)
        mu_force = FURNITURE_MU * th.kg * G
        checks.append(_force_check(mu_force, f"сдвинуть «{b0.label}» ({n(th.kg, 0)} кг) по полу"))
        speed = PUSH_SPEED
    else:
        support, top = _top_under(world, tx, tz, ignore)
        end = b0.moved(tx, tz, top, yaw1)
        hit = _hits(case, world, end, ignore | ({support} if support != "floor" else set()))
        if hit[0] == "wall":
            blocked = hit
            end = b0
        speed = CARRY_SPEED
        checks.append(SimCheck(id="force", label="Вес", status="supported" if th.kg <= 25 else "unknown",
                               numbers={"massKg": th.kg},
                               reason=f"перенести «{b0.label}» ({n(th.kg)} кг) в руках " + ("— под силу одному" if th.kg <= 25 else "— тяжело")))
    if blocked[0] is not None:
        who = "стена" if blocked[0] == "wall" else f"«{_label(case, blocked[0])}»"
        checks.append(SimCheck(id="path", label="Путь", status="contradicted", numbers={"overlapMm": round(blocked[1])},
                               reason=f"путь перегораживает {who}: «{b0.label}» остановится, не дойдя до цели "
                                      f"{n(math.hypot(tx - end.cx, tz - end.cz) / 1000, 2)} м"))
    else:
        checks.append(SimCheck(id="path", label="Путь", status="supported", reason="путь свободен: ни стен, ни мебели на дороге"))
    moved = math.hypot(end.cx - b0.cx, end.cz - b0.cz)
    dur = GRIP_S + moved / 1000 / speed + abs(norm_yaw(end.yaw - b0.yaw)) / 90
    track = []
    count = max(2, math.ceil(dur / DT) + 1)
    for i in range(count):
        k = min(1.0, i / (count - 1))
        e = 0.0 if k * dur < GRIP_S else (k * dur - GRIP_S) / max(dur - GRIP_S, 1e-6)
        e = e * e * (3 - 2 * e)
        cy = None
        if th.kind == "item":  # несут в руке: поднять, перенести, опустить
            base = b0.y0 + (end.y0 - b0.y0) * e
            cy = base + (b0.y1 - b0.y0) / 2 + math.sin(math.pi * e) * max(0.0, 300 + max(b0.y0, end.y0) - base)
        cur = b0.moved(b0.cx + (end.cx - b0.cx) * e, b0.cz + (end.cz - b0.cz) * e, b0.y0 + (end.y0 - b0.y0) * e,
                       b0.yaw + norm_yaw(end.yaw - b0.yaw) * e)
        track.append(_pose(s.atS + k * dur, cur, cy=cy))
    summary = (f"«{b0.label}» {('передвинули' if th.kind == 'furniture' else 'перенесли')} на {n(moved / 1000, 2)} м "
               f"за {n(dur)} с")
    if blocked[0] is not None:
        summary += ", но до цели не дойдёт"
    step = SimStep(stepId=s.id, kind="move", objectId=s.objectId, objectLabel=b0.label, objectKind=th.kind,  # type: ignore[arg-type]
                   sizeMm=[2 * b0.hw, b0.height, 2 * b0.hd], startS=s.atS, durationS=round(dur, 2), massKg=th.kg,
                   track=track, restsOn=support, endMm=[round(end.cx), round((end.y0 + end.y1) / 2), round(end.cz)],
                   checks=checks, numbers={"distanceMm": round(moved), "durationS": round(dur, 2)}, notes=notes,
                   verdict=_verdict(checks), summary=summary)  # type: ignore[arg-type]
    return step, {s.objectId: end, **{r: _carry(world[r].box, b0, end) for r in riders}}


def dependents_in(world: dict[str, Thing], fid: str) -> list[str]:
    """Что стоит на мебели fid сейчас (по ходу сценария): вещи и мебель, у которых низ на её верху."""
    base = world[fid].box
    out = []
    for tid, th in world.items():
        if tid == fid:
            continue
        b = th.box
        if abs(b.y0 - base.y1) <= FLOOR_SNAP and base.covers(b.cx, b.cz) and base.y1 > FLOOR_SNAP:
            out.append(tid)
    return out


def _carry(box: Box, old: Box, new: Box) -> Box:
    turn = math.radians(new.yaw - old.yaw)
    c, s_ = math.cos(turn), math.sin(turn)
    dx, dz = box.cx - old.cx, box.cz - old.cz
    return box.moved(new.cx + c * dx + s_ * dz, new.cz - s_ * dx + c * dz, box.y0 + new.y0 - old.y0, box.yaw + new.yaw - old.yaw)


def max_throw_speed(kg: float) -> float:
    """Предел скорости броска рукой, м/с: лёгкое — до 25 м/с, тяжёлое ограничено энергией (150 Дж)."""
    return min(ARM_SPEED, math.sqrt(2 * THROW_ENERGY / kg))


def _stuck(s: ScenarioStep, th: Thing, checks: list[SimCheck], notes: list[str], summary: str) -> tuple[SimStep, dict[str, Box]]:
    """Шаг, который физически не выполнить: предмет остаётся на месте."""
    b = th.box
    step = SimStep(stepId=s.id, kind=s.kind, objectId=s.objectId, objectLabel=b.label, objectKind=th.kind,  # type: ignore[arg-type]
                   sizeMm=[2 * b.hw, b.height, 2 * b.hd], startS=s.atS, durationS=0, massKg=th.kg, track=[_pose(s.atS, b)],
                   restsOn=None, endMm=[round(b.cx), round((b.y0 + b.y1) / 2), round(b.cz)], checks=checks, notes=notes,
                   verdict=_verdict(checks), summary=summary)  # type: ignore[arg-type]
    return step, {}


def _throw(case: Case, world: dict[str, Thing], s: ScenarioStep, th: Thing) -> tuple[SimStep, dict[str, Box]]:
    b0 = th.box
    half = b0.height / 2
    checks: list[SimCheck] = []
    notes: list[str] = []
    tx, tz = _target(case, world, s)
    # откуда
    if s.fromMm is not None:
        x0, y0, z0 = (float(v) for v in s.fromMm)
    elif s.fromId is not None:
        p = anchor(case, world, s.fromId)
        assert p is not None
        x0, y0, z0 = p[0], max(p[1], LIFT_MM), p[2]
    elif s.byId is not None and (who := case.get("objects", s.byId)) is not None and who.pointMm is not None:
        x0, y0, z0 = who.pointMm[0], HAND_MM, who.pointMm[2]
    else:
        x0, y0, z0 = b0.cx, max(b0.y0 + half, LIFT_MM), b0.cz
        notes.append(f"бросок с места предмета с высоты {n(y0 / 1000, 1)} м: точку броска можно задать")
    support, top = _top_under(world, tx, tz, {s.objectId})
    yT = top + half
    H = case.roomMm.height
    ceiling = H - half - 20
    if top + b0.height > H - 20:
        room = H - top
        checks.append(SimCheck(id="target", label="Цель", status="contradicted", numbers={"gapMm": round(room)},
                               reason=f"над {_q(case, support)} до потолка {room:.0f} мм, "
                                      f"а «{b0.label}» высотой {b0.height:.0f} мм: туда не поместится"))
        return _stuck(s, th, checks, notes, f"«{b0.label}» в цель не поместится")
    dx = math.hypot(tx - x0, tz - z0) / 1000
    dy = (yT - y0) / 1000
    ux, uz = ((tx - x0) / (dx * 1000), (tz - z0) / (dx * 1000)) if dx > 1e-6 else (0.0, 0.0)
    if dx < 0.05:
        vx, vy = 0.0, 0.0
    else:
        v2 = G * (dy + math.hypot(dx, dy))
        v = math.sqrt(max(v2, 0.0))
        theta = math.atan2(dy + math.hypot(dx, dy), dx)
        vx, vy = v * math.cos(theta), v * math.sin(theta)
        apex = y0 / 1000 + max(vy, 0) ** 2 / (2 * G)
        if apex > ceiling / 1000:
            rise = ceiling / 1000 - y0 / 1000
            if rise <= 0 or yT > ceiling:
                vy = 0.0
            else:
                vy = math.sqrt(2 * G * rise)
            disc = vy * vy + 2 * G * (y0 / 1000 - yT / 1000)
            if disc < 0:
                checks.append(SimCheck(id="ceiling", label="Потолок", status="contradicted", numbers={"ceilingMm": H},
                                       reason=f"цель выше точки броска, а потолок {n(H / 1000, 2)} м не даёт бросить навесом"))
                return _stuck(s, th, checks, notes, f"«{b0.label}» под этим потолком до цели не добросить")
            t_land = (vy + math.sqrt(disc)) / G
            vx = dx / t_land
            notes.append(f"потолок {n(H / 1000, 2)} м: траектория положе, чем при самом лёгком броске")
            checks.append(SimCheck(id="ceiling", label="Потолок", status="supported",
                                   reason="навесом не долетит — потолок; бросок ниже и сильнее", numbers={"ceilingMm": H}))
    speed = math.hypot(vx, vy)
    # полёт: время до цели по высоте
    disc = vy * vy + 2 * G * (y0 / 1000 - yT / 1000)
    t_land = (vy + math.sqrt(max(disc, 0.0))) / G if disc >= 0 else 0.0
    ignore = {s.objectId, *(set() if support == "floor" else {support})}
    hit: tuple[str | None, float] = (None, 0.0)
    t_hit = t_land
    hit_xyz = (tx, yT, tz)
    t = FLIGHT_DT
    while t < t_land - 1e-9:
        px = x0 + ux * vx * t * 1000
        pz = z0 + uz * vx * t * 1000
        py = y0 + (vy * t - G * t * t / 2) * 1000
        probe = b0.moved(px, pz, py - half, b0.yaw)
        who, depth = _hits(case, world, probe, ignore)
        if who is None and support != "floor" and probe.y0 < world[support].box.y1 - TOL and overlap(probe, world[support].box) > TOL:
            who, depth = support, overlap(probe, world[support].box)
        if who is not None:
            hit, t_hit, hit_xyz = (who, depth), t, (px, py, pz)
            break
        t += FLIGHT_DT
    if hit[0] is not None:
        hx, hy, hz = hit_xyz
        # отскок назад на полразмера и падение вниз на то, что под ним
        hx -= ux * (max(b0.hw, b0.hd) + 10)
        hz -= uz * (max(b0.hw, b0.hd) + 10)
        support, top = _top_under(world, hx, hz, {s.objectId}, hy)
        end = b0.moved(hx, hz, top, b0.yaw)
        drop_t = math.sqrt(max(0.0, 2 * (hy - half - top) / 1000 / G))
        who = "стена" if hit[0] == "wall" else f"«{_label(case, hit[0])}»"
        checks.append(SimCheck(id="target", label="Цель", status="contradicted",
                               numbers={"hitHeightMm": round(hy), "missMm": round(math.hypot(tx - hx, tz - hz))},
                               reason=f"на пути {who}: «{b0.label}» ударится о неё на высоте {n(hy / 1000, 2)} м и упадёт "
                                      f"в {n(math.hypot(tx - hx, tz - hz) / 1000, 2)} м от цели"))
        flight = t_hit + drop_t
    else:
        end = b0.moved(tx, tz, top, b0.yaw)
        flight = t_land
        checks.append(SimCheck(id="target", label="Цель", status="supported", numbers={"flightS": round(t_land, 2)},
                               reason=f"долетает: стены, потолок и мебель не мешают, полёт {n(t_land, 2)} с"))
    vmax = max_throw_speed(th.kg)
    nums = {"speedMs": round(speed, 2), "limitMs": round(vmax, 1), "massKg": th.kg}
    if th.kg > THROWABLE_KG:
        checks.append(SimCheck(id="speed", label="Бросок", status="contradicted", numbers=nums,
                               reason=f"«{b0.label}» весит около {n(th.kg, 0)} кг: такое не бросают"))
    elif speed <= 0.6 * vmax:
        checks.append(SimCheck(id="speed", label="Бросок", status="supported", numbers=nums,
                               reason=f"нужна скорость не меньше {n(speed)} м/с — обычный бросок (предел около {n(vmax, 0)} м/с)"))
    elif speed <= vmax:
        checks.append(SimCheck(id="speed", label="Бросок", status="supported", numbers=nums,
                               reason=f"нужна скорость не меньше {n(speed)} м/с — сильный бросок, но возможный (предел около {n(vmax, 0)} м/с)"))
    else:
        checks.append(SimCheck(id="speed", label="Бросок", status="contradicted", numbers=nums,
                               reason=f"нужна скорость {n(speed)} м/с, а рука разгонит {n(th.kg, 1)} кг не быстрее {n(vmax)} м/с"))
    if not th.known_mass:
        checks.append(SimCheck(id="support", label="Масса", status="unknown", numbers={"massKg": th.kg},
                               reason=f"масса «{b0.label}» неизвестна: взята {n(th.kg)} кг. Для тяжёлой вещи бросок труднее"))
    impact = math.hypot(vx, vy - G * min(t_hit, t_land)) if hit[0] is None else math.hypot(vx, vy)
    notes.append("отскок и скольжение после удара не считаются: место падения ± 0,3 м")
    # траектория для сцены: замах, полёт с кувырком, покой
    windup = 0.3
    track = [_pose(s.atS, b0)]
    start = b0.moved(x0, z0, y0 - half, b0.yaw)
    track.append(_pose(s.atS + windup, start))
    spins = max(0, round(flight * SPIN_DEG_S / 360))
    count = max(2, math.ceil(flight / DT) + 1)
    hx_end, hz_end = end.cx, end.cz
    for i in range(1, count):
        tt = flight * i / (count - 1)
        if hit[0] is None or tt <= t_hit:
            px = x0 + ux * vx * tt * 1000
            pz = z0 + uz * vx * tt * 1000
            py = y0 + (vy * tt - G * tt * tt / 2) * 1000
        else:
            dt_ = tt - t_hit
            px, pz = hx_end, hz_end
            py = max(end.y0 + half, hit_xyz[1] - G * dt_ * dt_ / 2 * 1000)
        roll = spins * 360 * tt / flight if th.kind == "item" else 0.0
        track.append(_pose(s.atS + windup + tt, b0.moved(px, pz, py - half, b0.yaw), roll=roll))
    track[-1] = _pose(s.atS + windup + flight, end)
    dur = windup + flight
    summary = (f"«{b0.label}» бросили: {'долетает до цели' if hit[0] is None else 'до цели не долетает'}, "
               f"скорость не меньше {n(speed)} м/с, полёт {n(flight, 2)} с")
    step = SimStep(stepId=s.id, kind="throw", objectId=s.objectId, objectLabel=b0.label, objectKind=th.kind,  # type: ignore[arg-type]
                   sizeMm=[2 * b0.hw, b0.height, 2 * b0.hd], startS=s.atS, durationS=round(dur, 2), massKg=th.kg,
                   track=track, restsOn=support, endMm=[round(end.cx), round(end.y0 + half), round(end.cz)], checks=checks,
                   numbers={"speedMs": round(speed, 2), "flightS": round(flight, 2), "impactMs": round(impact, 1),
                            "releaseMm": round(y0), "distanceMm": round(dx * 1000)},
                   notes=notes, verdict=_verdict(checks), summary=summary)  # type: ignore[arg-type]
    return step, {s.objectId: end}


def _lying(b: Box, along_z: bool, sign: float, alpha: float) -> tuple[Box, float, float, float]:
    """Ящик, наклонённый на alpha (рад) вокруг нижнего ребра в сторону своей оси z (along_z) или x, знак — сторона.
    Возвращает (ящик-оболочку для проверок, центр по высоте, pitch, roll в градусах)."""
    (ux, uz), (vx, vz) = b.axes()
    ax, az = (vx, vz) if along_z else (ux, uz)
    half_w = b.hd if along_z else b.hw
    h = b.height
    # ребро опрокидывания и центр относительно него в плоскости (s вдоль направления, y вверх)
    s0, y0 = -half_w, h / 2
    s1 = s0 * math.cos(alpha) + y0 * math.sin(alpha)
    y1 = -s0 * math.sin(alpha) + y0 * math.cos(alpha)
    px, pz = b.cx + sign * ax * half_w, b.cz + sign * az * half_w
    cx, cz = px + sign * ax * s1, pz + sign * az * s1
    cy = b.y0 + y1
    # оболочка: проекция наклонённого ящика на свою ось и на высоту
    ext_s = half_w * math.cos(alpha) + (h / 2) * math.sin(alpha)
    ext_y = half_w * math.sin(alpha) + (h / 2) * math.cos(alpha)
    shell = replace(b, cx=cx, cz=cz, y0=cy - ext_y, y1=cy + ext_y, **({"hd": ext_s} if along_z else {"hw": ext_s}))
    deg = math.degrees(alpha) * sign
    pitch, roll = (deg, 0.0) if along_z else (0.0, -deg)
    return shell, cy, pitch, roll


def _tilt_hit(case: Case, world: dict[str, Thing], b: Box, along_z: bool, sign: float, alpha: float,
              ignore: set[str]) -> str | None:
    """Во что упрётся ящик, наклонённый на alpha вокруг нижнего ребра: точки его граней через 10 см
    проверяются на стены и на чужую мебель. Оболочка-ящик тут слишком груба: упиралась бы заранее."""
    (ux, uz), (vx, vz) = b.axes()
    ax, az = (vx, vz) if along_z else (ux, uz)
    cx_, cz_ = (ux, uz) if along_z else (vx, vz)
    half_w, half_c = (b.hd, b.hw) if along_z else (b.hw, b.hd)
    h = b.height
    px, pz = b.cx + sign * ax * half_w, b.cz + sign * az * half_w
    ca, sa = math.cos(alpha), math.sin(alpha)
    poly = floor_polygon(case)
    outline: list[tuple[float, float]] = []
    for (s0, y0), (s1, y1) in (((0, 0), (0, h)), ((0, h), (-2 * half_w, h)), ((-2 * half_w, h), (-2 * half_w, 0))):
        k = max(1, math.ceil(math.hypot(s1 - s0, y1 - y0) / 100))
        outline += [(s0 + (s1 - s0) * i / k, y0 + (y1 - y0) * i / k) for i in range(k + 1)]
    cross = max(2, math.ceil(2 * half_c / 150))
    others = [(tid, th.box) for tid, th in world.items() if tid not in ignore and th.kind == "furniture"]
    # углы и верхние рёбра соседей внутри наклонённого ящика: край кровати под падающим шкафом
    for tid, o in others:
        pts = o.corners()
        for (ax_, az_), (bx_, bz_) in zip(pts, pts[1:] + pts[:1]):
            k = max(1, math.ceil(math.hypot(bx_ - ax_, bz_ - az_) / 50))
            for i in range(k + 1):
                x = ax_ + (bx_ - ax_) * i / k
                z = az_ + (bz_ - az_) * i / k
                ds = (x - px) * sign * ax + (z - pz) * sign * az
                dc = (x - px) * cx_ + (z - pz) * cz_
                if abs(dc) > half_c - TOL:
                    continue
                for yy in (o.y0, o.y1):
                    dy = yy - b.y0
                    s1 = ds * ca - dy * sa
                    y1 = ds * sa + dy * ca
                    if -2 * half_w + TOL < s1 < -TOL and TOL < y1 < h - TOL:
                        return tid
    for sp, yp in outline:
        s_ = sp * ca + yp * sa
        y_ = b.y0 - sp * sa + yp * ca
        for j in range(cross + 1):
            c = -half_c + 2 * half_c * j / cross
            x = px + sign * ax * s_ + cx_ * c
            z = pz + sign * az * s_ + cz_ * c
            if s_ > TOL and not on_floor(poly, x, z):
                return "wall"
            for tid, o in others:
                if o.y0 + TOL < y_ < o.y1 - TOL and o.covers(x, z, -TOL):
                    return tid
    return None


def _topple(case: Case, world: dict[str, Thing], s: ScenarioStep, th: Thing) -> tuple[SimStep, dict[str, Box]]:
    b0 = th.box
    tx, tz = _target(case, world, s)
    lx, lz = b0.local(tx, tz)
    if abs(lx) < 1 and abs(lz) < 1:
        raise ScenarioError(f"шаг {s.id}: укажите, в какую сторону падает «{b0.label}» — точку рядом с ним")
    along_z = abs(lz) / max(b0.hd, 1) >= abs(lx) / max(b0.hw, 1)
    sign = 1.0 if (lz if along_z else lx) > 0 else -1.0
    w = 2 * (b0.hd if along_z else b0.hw) / 1000
    h = b0.height / 1000
    beta = math.atan2(w, h)  # наклон, после которого центр масс уже за ребром
    riders = dependents_in(world, s.objectId)
    ignore = {s.objectId, *riders}
    ignore |= _touching(world, b0, ignore)
    checks: list[SimCheck] = []
    notes: list[str] = []
    hp = min(h, PUSH_HEIGHT)
    force = th.kg * G * (w / 2) / hp
    checks.append(_force_check(force, f"опрокинуть «{b0.label}» толчком на высоте {n(hp, 1)} м"))
    if b0.y0 > FLOOR_SNAP:
        notes.append(f"«{b0.label}» стоит не на полу: считается наклон до 90° на месте, без падения с опоры")
    # падение: поворот вокруг ребра, как звено в physics.swing
    d = math.hypot(w, h) / 2
    rg = math.sqrt((w * w + h * h) / 12)
    sw = swing(d=d, rg=rg, reach=0.0, theta0=0.02, omega0=0.2, ground=lambda _x: -10.0,
               theta_max=math.pi / 2 - beta)
    # упрётся ли по дороге
    alpha_end = math.pi / 2
    blocker: str | None = None
    for deg in range(int(math.degrees(beta)) + 1, 91):
        who = _tilt_hit(case, world, b0, along_z, sign, math.radians(deg), ignore)
        if who is not None:
            alpha_end = math.radians(deg - 1)
            blocker = who
            break
    if blocker is not None:
        who = "стену" if blocker == "wall" else f"«{_label(case, blocker)}»"
        checks.append(SimCheck(id="tip", label="Падение", status="unknown", numbers={"tiltDeg": round(math.degrees(alpha_end))},
                               reason=f"упрётся в {who} и останется под наклоном {math.degrees(alpha_end):.0f}°, до пола не долетит"))
    else:
        checks.append(SimCheck(id="tip", label="Падение", status="supported", numbers={"durationS": round(sw.duration, 2)},
                               reason=f"место свободно: «{b0.label}» ляжет на пол за {n(sw.duration, 2)} с после толчка"))
    push_s = 0.6
    track: list[SimPose] = []
    count_push = max(2, round(push_s / DT))
    for i in range(count_push + 1):
        a = beta * (i / count_push) ** 2
        shell, cy, pitch, roll = _lying(b0, along_z, sign, min(a, alpha_end))
        track.append(_pose(s.atS + push_s * i / count_push, shell, pitch, roll, cy=cy))
    fall_s = 0.0
    step_n = max(1, round(DT / (sw.times[1] - sw.times[0]))) if len(sw.times) > 1 else 1
    for t_, th_ in list(zip(sw.times, sw.thetas))[::step_n] + [(sw.times[-1], sw.thetas[-1])]:
        a = min(th_ + beta, alpha_end)
        shell, cy, pitch, roll = _lying(b0, along_z, sign, a)
        track.append(_pose(s.atS + push_s + t_, shell, pitch, roll, cy=cy))
        fall_s = t_
        if a >= alpha_end:
            break
    end_shell, cy_end, pitch_end, roll_end = _lying(b0, along_z, sign, alpha_end)
    track.append(_pose(s.atS + push_s + fall_s, end_shell, pitch_end, roll_end, cy=cy_end))
    dur = push_s + fall_s
    moved = {s.objectId: end_shell}
    for r in riders:  # что стояло сверху — падает вниз на то, что под ним
        rb = world[r].box
        sup, top = _top_under(world, rb.cx, rb.cz, ignore, rb.y0)
        moved[r] = rb.moved(rb.cx, rb.cz, top, rb.yaw)
        notes.append(f"«{rb.label}» сверху упадёт на {'пол' if sup == 'floor' else _label(case, sup)}")
    onto = "на пол" if blocker is None else ("к стене" if blocker == "wall" else f"на «{_label(case, blocker)}»")
    summary = f"«{b0.label}» опрокинули {onto} за {n(dur, 1)} с: нужно около {force:.0f} Н"
    step = SimStep(stepId=s.id, kind="topple", objectId=s.objectId, objectLabel=b0.label, objectKind=th.kind,  # type: ignore[arg-type]
                   sizeMm=[2 * b0.hw, b0.height, 2 * b0.hd], startS=s.atS, durationS=round(dur, 2), massKg=th.kg,
                   track=track, restsOn=blocker if blocker not in (None, "wall") else ("wall" if blocker else "floor"),
                   endMm=[round(end_shell.cx), round(cy_end), round(end_shell.cz)], checks=checks,
                   numbers={"forceN": round(force), "durationS": round(dur, 2), "tiltDeg": round(math.degrees(alpha_end)),
                            "tipDeg": round(math.degrees(beta))},
                   notes=notes, verdict=_verdict(checks), summary=summary)  # type: ignore[arg-type]
    return step, moved


def simulate(case: Case, scenario: Scenario) -> SimulationResult:
    errors = validate_scenario(case, scenario)
    if errors:
        raise ScenarioError("; ".join(errors))
    world = things(case)
    out: list[SimStep] = []
    order = sorted(range(len(scenario.steps)), key=lambda i: (scenario.steps[i].atS, i))
    for i in order:
        s = scenario.steps[i]
        th = world[s.objectId]
        fn = {"move": _move, "throw": _throw, "topple": _topple}[s.kind]
        step, moved = fn(case, world, s, th)
        out.append(step)
        for tid, box in moved.items():
            world[tid] = replace(world[tid], box=box)
    rank = {"consistent": 0, "gaps": 1, "inconsistent": 2}
    verdict = max((s.verdict for s in out), key=lambda v: rank[v], default="consistent")
    bad = [s for s in out if s.verdict == "inconsistent"]
    if not out:
        summary = "в сценарии нет шагов"
    elif bad:
        summary = "физически не сходится: " + "; ".join(f"«{s.objectLabel}» ({KIND_RU[s.kind]})" for s in bad)
    elif verdict == "gaps":
        summary = "возможно, но есть что уточнить: " + "; ".join(s.objectLabel for s in out if s.verdict == "gaps")
    else:
        summary = f"все шаги физически возможны ({len(out)})"
    end = max((s.startS + s.durationS for s in out), default=0.0)
    return SimulationResult(scenarioId=scenario.id, steps=out, endS=round(end, 2), verdict=verdict,  # type: ignore[arg-type]
                            summary=summary)


# --- описание места для модели ИИ -------------------------------------------------------------------------------


STEP_KINDS = {
    "move": "передвинули или перенесли: objectId, toId (куда: мебель, метка, проём, место) или toMm, atS, можно yawDeg",
    "throw": "бросили: objectId (вещь или лёгкая мебель), toId — куда упал, fromId — откуда бросили (человек, проём, мебель), atS",
    "topple": "опрокинули: objectId (мебель), toId — в чью сторону упал, atS",
}

BRIEF_RULES = [
    "Предлагай только шаги из stepKinds и ссылки только на id из items.",
    "Не пиши координаты, скорости, силы и время полёта: их считает сервер.",
    "Сценарий — версия событий: сервер проверит физику, человек примет или отклонит.",
    "Дверь и окно — часть стены, их не двигают.",
]


def scene_brief(case: Case, state: CaseState) -> SceneBrief:
    world = things(case)
    items: list[BriefItem] = []
    for f in case.furniture:
        b = Box.of(f)
        th = world.get(f.id)
        on = rests_on(case, b) if f.model not in FIXED else None
        items.append(BriefItem(id=f.id, label=f.label, kind="furniture", model=f.model,
                               centerMm=[round(b.cx), round((b.y0 + b.y1) / 2), round(b.cz)],
                               sizeMm=[round(2 * b.hw), round(b.height), round(2 * b.hd)], yawDeg=f.yawDeg, restsOn=on,
                               massKg=th.kg if th else None, movable=th is not None,
                               throwable=th is not None and th.kg <= THROWABLE_KG))
    for o in case.objects:
        if o.pointMm is None:
            continue
        th = world.get(o.id)
        items.append(BriefItem(id=o.id, label=o.label, kind="person" if o.kind == "person" else "item", model=o.model,
                               centerMm=[round(v) for v in o.pointMm], massKg=th.kg if th else None,
                               movable=th is not None, throwable=th is not None))
    for op in case.openings:
        if op.anchorMm is not None:
            items.append(BriefItem(id=op.id, label=op.label, kind="opening", centerMm=[round(v) for v in op.anchorMm]))
    for p in case.places:
        a = anchor(case, world, p.id)
        if a is not None:
            items.append(BriefItem(id=p.id, label=p.label, kind="place", centerMm=[round(v) for v in a]))
    hyps = [{"id": h.id, "title": h.title, "narrative": h.narrative or ""} for h in state.hypotheses]
    return SceneBrief(caseId=case.id, roomMm=case.roomMm, floorMm=[[x, z] for x, z in floor_polygon(case)], items=items,
                      hypotheses=hyps, stepKinds=STEP_KINDS, rules=BRIEF_RULES)


__all__ = ["ScenarioError", "simulate", "validate_scenario", "ai_scenario", "scene_brief", "things", "max_throw_speed"]
