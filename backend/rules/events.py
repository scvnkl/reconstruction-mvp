"""Событие версии и его физика: кто, как и обо что ударился и возможно ли это физически. Задание 14.

Версия задаёт утверждения (где была голова в момент удара, кто был рядом, куда вели капли). Отсюда
сервер выводит механизм травмы (если версия его не назвала) и причину падения из обстановки дела:
стремянка рядом — падение с высоты, ступени — оступился, предмет на полу — споткнулся, иначе поскользнулся.
Потом считает физику механизма (backend/experts/physics.py) и проверяет версию по четырём вопросам:

  head_height — на какой высоте была голова по брызгам и бывает ли так при этом механизме;
  fall_cause  — есть ли в обстановке то, из-за чего человек упал;
  reach       — может ли голова при этом механизме оказаться там, где был удар;
  transport   — как тело попало туда, где его нашли: само (скатилось), перетащили или версия молчит.

Проверки по уликам (расчёт брызг, наблюдения) помечены basis="evidence", по утверждениям версии — "version".
Ничего не задано под конкретное дело: другая мебель и другие брызги — другие выводы без правки кода.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, replace

from backend.experts import physics as ph
from contracts import BpaResult, Case, Hypothesis
from contracts.models import EventPlan, PhysicsCheck, PhysicsFact, PhysicsPhase, PhysicsReport

MECHANISM_LABEL = {
    "trip": "споткнулся и упал вперёд",
    "slip": "поскользнулся и упал навзничь",
    "misstep": "оступился на ступенях",
    "fall_from_height": "упал с высоты (стремянка)",
    "push": "толкнули, упал",
    "collapse": "потерял сознание и упал",
    "strike_standing": "удар по голове стоящему",
    "strike_sitting": "удар по голове сидящему",
    "strike_lying": "удар по голове лежащему",
}
FALLS = ("trip", "slip", "misstep", "fall_from_height", "push", "collapse")
STRIKES = ("strike_standing", "strike_sitting", "strike_lying")

# Высота центра головы над опорой (пол, ступень) в момент удара, мм: при падении голова бьётся о пол или ступень
# (рядом с ребром ступени центр головы может быть ниже верха соседней ступени), стоя и сидя — по росту.
HEAD_BAND = {
    "fall": (-150.0, 350.0),
    "strike_lying": (-150.0, 400.0),
    "strike_sitting": (850.0, 1400.0),
    "strike_standing": (1300.0, 1850.0),
}
# Удар головой о край мебели при падении: центр головы не выше края на радиус головы с запасом.
EDGE_BELOW, EDGE_ABOVE, EDGE_NEAR = 100.0, 120.0, 400.0
LADDER_NEAR = 2500.0
STAIRS_NEAR = 1500.0
OBSTACLE_NEAR = 2000.0
SEAT_NEAR = 900.0
ATTACKER_REACH = 1300.0
# Тело после удара о пол само смещается не больше чем на длину корпуса и короткое скольжение.
SELF_MOVE = 1200.0
WALKABLE = ("step", "landing")
PASSABLE = ("door", "window")
EDGE_MODELS = ("desk", "chair", "bench", "cabinet", "sink", "shelf", "device", "fume_hood", "rail")
TRIP_ITEMS = ("box", "briefcase", "bag", "ladder")


def _num(mm: float) -> str:
    return f"{mm / 1000:.2f}".replace(".", ",").replace("-", "−")


def _m(mm: float) -> str:
    return _num(mm) + " м"


def _range(a: float, b: float) -> str:
    return f"{_num(a)}…{_num(b)} м" if a < 0 else f"{_num(a)}–{_num(b)} м"


def _plural(n: int, one: str, few: str, many: str) -> str:
    if n % 10 == 1 and n % 100 != 11:
        return f"{n} {one}"
    if 2 <= n % 10 <= 4 and not 12 <= n % 100 <= 14:
        return f"{n} {few}"
    return f"{n} {many}"


# ---------------------------------------------------------------------------
# Геометрия дела
# ---------------------------------------------------------------------------

def support_height(case: Case, x: float, z: float) -> float:
    """Высота пола в точке: верх ступени или площадки под ней, иначе 0 (как floorAt в сцене)."""
    h = 0.0
    for f in case.furniture:
        if f.model in WALKABLE and f.minMm[0] <= x <= f.maxMm[0] and f.minMm[2] <= z <= f.maxMm[2]:
            h = max(h, f.maxMm[1])
    return h


def _rect_dist(rect: list[float], x: float, z: float) -> float:
    x0, z0, x1, z1 = rect
    return math.hypot(max(x0 - x, 0.0, x - x1), max(z0 - z, 0.0, z - z1))


#: допуск досягаемости, мм: поза в момент удара и место опоры известны не точнее
REACH_TOL = 200.0


def reach_fit(near: float, far: float, reach: list[float] | tuple[float, float], tol: float = REACH_TOL) -> str:
    """Достаёт ли голова от опоры до точки удара. Опора — место, а не точка: расстояние от near (ближний край)
    до far (дальний угол). too_far — даже от ближнего края дальше досягаемости; too_near — даже от дальнего угла
    ближе, чем голова оказывается; fits — ближний край уже в досягаемости; zone — достаёт, если стоял в дальней части."""
    lo, hi = reach
    if near > hi + tol:
        return "too_far"
    if far < lo - tol:
        return "too_near"
    return "fits" if near >= lo - tol else "zone"


def _rect_far(rect: list[float], x: float, z: float) -> float:
    """Расстояние от точки до самого дальнего угла прямоугольника, мм."""
    x0, z0, x1, z1 = rect
    return math.hypot(max(abs(x - x0), abs(x - x1)), max(abs(z - z0), abs(z - z1)))


def _foot(f) -> list[float]:
    return [f.minMm[0], f.minMm[2], f.maxMm[0], f.maxMm[2]]


def _place_rect(case: Case, place_id: str | None) -> list[float] | None:
    p = case.get("places", place_id)
    return list(p.rectMm) if p and p.rectMm else None


def _center(rect: list[float]) -> tuple[float, float]:
    return (rect[0] + rect[2]) / 2, (rect[1] + rect[3]) / 2


def _blocked(case: Case, x: float, z: float, pad: float = 150.0) -> bool:
    """Точка занята мебелью на уровне тела или стеной."""
    if x < pad or z < pad or x > case.roomMm.width - pad or z > case.roomMm.depth - pad:
        return True
    floor = support_height(case, x, z)
    for f in case.furniture:
        if f.model in WALKABLE or f.model in PASSABLE:
            continue
        if f.maxMm[1] <= floor + 50 or f.minMm[1] >= floor + 1900:
            continue
        if f.minMm[0] - pad <= x <= f.maxMm[0] + pad and f.minMm[2] - pad <= z <= f.maxMm[2] + pad:
            return True
    return False


def _stairs(case: Case, x: float, z: float) -> tuple[list, float, float] | None:
    """Ступени у точки (в пределах STAIRS_NEAR): список, подъём и проступь одной ступени."""
    steps = [f for f in case.furniture if f.model == "step"]
    near = [f for f in steps if _rect_dist(_foot(f), x, z) <= STAIRS_NEAR]
    if not near:
        return None
    tops = sorted({f.maxMm[1] for f in steps})
    diffs = [b - a for a, b in zip([0.0, *tops], tops) if b - a > 1]
    rise = min(diffs) if diffs else near[0].maxMm[1]
    run = min(min(f.maxMm[0] - f.minMm[0], f.maxMm[2] - f.minMm[2]) for f in near)
    return near, rise, run


def _ladder(case: Case, x: float, z: float, prefer: str | None = None):
    """Стремянка рядом: мебель «ladder» или предмет-стремянка. Высота ступеньки — 3/4 длины."""
    cands = []
    for f in case.furniture:
        if f.model == "ladder" or (prefer and f.id == prefer):
            length = max(f.maxMm[0] - f.minMm[0], f.maxMm[1] - f.minMm[1], f.maxMm[2] - f.minMm[2])
            cands.append((f.id, f.label, _foot(f), length))
    for o in case.objects:
        if o.kind == "item" and o.pointMm and (o.model == "ladder" or "стремян" in o.label.lower() or (prefer and o.id == prefer)):
            if any(_rect_dist(c[2], o.pointMm[0], o.pointMm[2]) < 300 for c in cands):
                continue
            r = [o.pointMm[0] - 200, o.pointMm[2] - 200, o.pointMm[0] + 200, o.pointMm[2] + 200]
            cands.append((o.id, o.label, r, 800.0))
    cands = [c for c in cands if prefer in (None, c[0]) or _rect_dist(c[2], x, z) <= LADDER_NEAR]
    cands.sort(key=lambda c: (c[0] != prefer, _rect_dist(c[2], x, z)))
    if not cands or (prefer is None and _rect_dist(cands[0][2], x, z) > LADDER_NEAR):
        return None
    cid, label, rect, length = cands[0]
    return cid, label, rect, min(1200.0, 0.75 * length)


def _obstacle(case: Case, x: float, z: float):
    """Предмет на полу, о который можно споткнуться: низкая мебель или крупный предмет."""
    best = None
    for f in case.furniture:
        if f.model in WALKABLE or f.model in PASSABLE or f.maxMm[1] > 450:
            continue
        d = _rect_dist(_foot(f), x, z)
        if d <= OBSTACLE_NEAR and (best is None or d < best[3]):
            best = (f.id, f.label, _foot(f), d)
    for o in case.objects:
        if o.kind == "item" and o.pointMm and o.model in TRIP_ITEMS and o.pointMm[1] < 300:
            r = [o.pointMm[0] - 200, o.pointMm[2] - 200, o.pointMm[0] + 200, o.pointMm[2] + 200]
            d = _rect_dist(r, x, z)
            if d <= OBSTACLE_NEAR and (best is None or d < best[3]):
                best = (o.id, o.label, r, d)
    return best


def _edge(case: Case, x: float, z: float, lo: float, hi: float):
    """Край мебели у головы, о который она могла удариться при падении на высоте [lo, hi]."""
    for f in case.furniture:
        if f.model not in EDGE_MODELS:
            continue
        top = f.maxMm[1]
        if _rect_dist(_foot(f), x, z) <= EDGE_NEAR and hi >= top - EDGE_BELOW and lo <= top + EDGE_ABOVE:
            return f
    return None


def _slump_geometry(case: Case, head: list[float]):
    """Сидит головой в точке head: наклон корпуса (как в сцене: сустав на 70 мм выше сиденья, до головы 750 мм)
    и на сколько голова опустится, пока не ляжет на стол перед ним (центр головы — на 110 мм выше столешницы)."""
    chair = min((f for f in case.furniture if f.model == "chair"),
                key=lambda f: _rect_dist(_foot(f), head[0], head[2]), default=None)
    if chair and _rect_dist(_foot(chair), head[0], head[2]) > 1500:
        chair = None
    seat = min(480.0, chair.maxMm[1] * 0.5) if chair else support_height(case, head[0], head[2])
    lean0 = math.acos(min(1.0, max(0.35, (head[1] - seat - 70) / 750)))
    desk = next((f for f in case.furniture if f.model in ("desk", "bench")
                 and _rect_dist(_foot(f), head[0], head[2]) <= 600 and f.maxMm[1] < head[1]), None)
    drop = (head[1] - (desk.maxMm[1] + 110)) / 1000 if desk else 0.0
    return lean0, max(0.0, drop), desk


def _free_near(case: Case, x: float, z: float, radius: float) -> bool:
    for i in range(24):
        a = 2 * math.pi * i / 24
        for r in (radius * 0.45, radius * 0.7, radius):
            if not _blocked(case, x + math.sin(a) * r, z + math.cos(a) * r):
                return True
    return False


# ---------------------------------------------------------------------------
# Что говорит версия
# ---------------------------------------------------------------------------

def victim_of(case: Case) -> str | None:
    """Пострадавший: тот, кого наблюдали лежащим (последнее такое наблюдение); иначе «пострадавший» в подписи."""
    lying = [o for o in case.observations if o.pose == "lying" and o.t is not None]
    if lying:
        return max(lying, key=lambda o: o.t).objectId
    return next((o.id for o in case.objects if o.kind == "person" and "пострадав" in o.label.lower()), None)


def _found(case: Case, victim: str | None):
    obs = sorted((o for o in case.observations if o.objectId == victim and o.pose == "lying" and o.t is not None),
                 key=lambda o: o.t)
    return obs[0] if obs else None


@dataclass
class _Event:
    victim: str | None
    attacker: str | None
    via: str | None
    weapon: str | None
    impact_place: str | None
    pattern: str | None
    band: tuple[float, float] | None
    head: list[float] | None
    head_fits: bool
    posture: str | None
    drag_to: str | None
    drag_from: str | None
    place_inferred: bool = False


def _event(case: Case, h: Hypothesis, origins: dict[str, BpaResult]) -> _Event:
    victim = victim_of(case)
    preds = [p for p in h.predictions if p.expect]
    impact = next((p.claim for p in preds if p.claim.kind == "blood_origin" and p.claim.placeId), None)
    presence = [p.claim for p in preds if p.claim.kind in ("at", "sometime", "throughout")
                and p.claim.objectId != victim and (o := case.get("objects", p.claim.objectId)) and o.kind == "person"]
    at_impact = next((c for c in presence if impact and c.placeId == impact.placeId), None)
    attacker = (at_impact or (presence[0] if presence else None))
    clearance = next((p.claim for p in preds if p.claim.kind == "clearance"), None)
    weapon = None
    for p in preds:
        if p.claim.kind == "presumptive_test":
            s = case.get("samples", p.claim.sampleId)
            o = case.get("objects", s.objectId) if s and s.objectId else None
            if o and o.kind == "item":
                weapon = o.id
                break
    drip = next((p.claim for p in preds if p.claim.kind == "drip_direction"), None)
    head, fits, posture, band = None, False, None, None
    impact_place, pattern, inferred = (impact.placeId, impact.patternId, False) if impact else (None, None, False)
    if impact:
        rect = _place_rect(case, impact.placeId)
        band = (float(impact.heightMm[0]), float(impact.heightMm[1]))
        r = origins.get(impact.patternId)
        if rect and r:
            o = r.medianMm
            fits = (rect[0] <= o[0] <= rect[2] and rect[1] <= o[2] <= rect[3]
                    and band[0] - 150 <= o[1] <= band[1] + 150)
        if fits:
            head = list(origins[impact.patternId].medianMm)
        elif rect:
            cx, cz = _center(rect)
            head = [cx, (band[0] + band[1]) / 2, cz]
    if head is None:
        # Версия не называет точного места удара (нет прогноза о брызгах или место без границ, например «лаборатория»).
        # Тогда место — по уликам: где по расчёту брызг была голова. Так часто отвечает ИИ-детектив.
        got = _impact_from_evidence(case, impact, origins)
        if got:
            impact_place, pattern, head = got
            fits = band is None or band[0] - 150 <= head[1] <= band[1] + 150
            if not fits:
                head = [head[0], (band[0] + band[1]) / 2, head[2]]
            inferred = True
    if head:
        rel = head[1] - support_height(case, head[0], head[2])
        posture = "lying" if rel < 600 else "sitting" if rel < 1450 else "standing"
    return _Event(victim=victim, attacker=attacker.objectId if attacker else None,
                  via=clearance.openingId if clearance else None, weapon=weapon,
                  impact_place=impact_place, pattern=pattern,
                  band=band, head=head, head_fits=fits, posture=posture,
                  drag_to=drip.toPlaceId if drip else None, drag_from=drip.fromPlaceId if drip else None,
                  place_inferred=inferred)


def _within(case: Case, place_id: str, parent_id: str) -> bool:
    """Место place_id — это parent_id или лежит внутри него (по цепочке parentId)."""
    seen: set[str] = set()
    cur: str | None = place_id
    while cur and cur not in seen:
        if cur == parent_id:
            return True
        seen.add(cur)
        p = case.get("places", cur)
        cur = p.parentId if p else None
    return False


def place_at(case: Case, x: float, z: float) -> str | None:
    """Самое узкое место дела с границами, внутри которого точка (x, z)."""
    inside = [p for p in case.places if p.rectMm and p.rectMm[0] <= x <= p.rectMm[2] and p.rectMm[1] <= z <= p.rectMm[3]]
    if not inside:
        return None
    return min(inside, key=lambda p: (p.rectMm[2] - p.rectMm[0]) * (p.rectMm[3] - p.rectMm[1])).id


def _impact_from_evidence(case: Case, impact, origins: dict[str, BpaResult]) -> tuple[str, str, list[float]] | None:
    """Место удара по расчёту брызг: узор, который называет версия, иначе единственный узор удара в деле.
    Если версия назвала место без границ, точка должна лежать внутри него."""
    if impact is not None:
        pid = impact.patternId
    else:
        impacts = [p.id for p in case.patterns if p.kind == "impact" and p.id in origins]
        pid = impacts[0] if len(impacts) == 1 else None
    r = origins.get(pid) if pid else None
    if not r:
        return None
    o = r.medianMm
    place = place_at(case, o[0], o[2])
    if not place or (impact is not None and impact.placeId and not _within(case, place, impact.placeId)):
        return None
    return place, pid, [float(v) for v in o]


def infer_mechanism(case: Case, ev: _Event) -> str | None:
    """Механизм по версии и обстановке: второй человек и высота головы, рядом стремянка, ступени или предмет."""
    if ev.posture is None or ev.head is None:
        return None
    other = ev.attacker is not None or ev.via is not None
    if ev.posture == "sitting":
        return "strike_sitting" if other else "collapse"
    if ev.posture == "standing":
        return "strike_standing" if other else "collapse"
    if other:
        return "push"
    x, z = ev.head[0], ev.head[2]
    if _ladder(case, x, z):
        return "fall_from_height"
    if _stairs(case, x, z):
        return "misstep"
    if _obstacle(case, x, z):
        return "trip"
    return "slip"


# ---------------------------------------------------------------------------
# Проверки
# ---------------------------------------------------------------------------

def _evidence_heads(case: Case, ev: _Event, origins: dict[str, BpaResult]) -> list[tuple[str, BpaResult]]:
    """Брызги, по которым судить о голове: те, что называет версия; иначе — единственный узор удара в деле."""
    if ev.pattern:
        return [(ev.pattern, origins[ev.pattern])] if ev.pattern in origins else []
    impacts = [p.id for p in case.patterns if p.kind == "impact" and p.id in origins]
    return [(impacts[0], origins[impacts[0]])] if len(impacts) == 1 else []


def _band_of(mechanism: str) -> tuple[float, float]:
    return HEAD_BAND["fall"] if mechanism in FALLS else HEAD_BAND[mechanism]


def head_fact(case: Case, pattern_id: str, r: BpaResult) -> PhysicsFact:
    """Голова в момент удара по брызгам — и какие механизмы дают такую высоту (без всякой версии)."""
    x, _, z = r.medianMm
    sup = support_height(case, x, z)
    lo, hi = r.heightRangeMm[0] - sup, r.heightRangeMm[1] - sup
    compatible = []
    for mech in (*FALLS, *STRIKES):
        a, b = _band_of(mech)
        edge = mech in FALLS and _edge(case, x, z, r.heightRangeMm[0], r.heightRangeMm[1])
        if (hi >= a and lo <= b) or edge:
            compatible.append(mech)
    posture = "у лежащего или падающего (удар о пол, ступень)" if hi < 600 else "у сидящего" if hi < 1450 else "у стоящего"
    # опора на нуле дела (пол) — второе число повторило бы первое
    zero = f" ({_range(*r.heightRangeMm)} над нулём дела)" if abs(sup) >= 5 else ""
    where = "над опорой" if zero else "над полом"
    text = f"По брызгам {pattern_id} голова в момент удара была на высоте {_range(lo, hi)} {where}{zero}: так бывает {posture}."
    return PhysicsFact(patternId=pattern_id, headMm=[round(v, 1) for v in r.medianMm],
                       heightRangeMm=list(r.heightRangeMm), aboveSupportMm=[round(lo, 1), round(hi, 1)],
                       compatible=compatible, text=text)


def _check_head(case: Case, mech: str, ev: _Event, origins: dict[str, BpaResult]) -> PhysicsCheck | None:
    a, b = _band_of(mech)
    what = MECHANISM_LABEL[mech]
    heads = _evidence_heads(case, ev, origins)
    if heads:
        pid, r = heads[0]
        x, _, z = r.medianMm
        sup = support_height(case, x, z)
        lo, hi = r.heightRangeMm[0] - sup, r.heightRangeMm[1] - sup
        basis, src = "evidence", [pid]
        where = f"По брызгам {pid} голова в момент удара была на {_range(lo, hi)} над {'ступенью' if sup > 0 else 'полом'}."
    elif ev.head and ev.band:
        x, z = ev.head[0], ev.head[2]
        sup = support_height(case, x, z)
        lo, hi = ev.band[0] - sup, ev.band[1] - sup
        basis, src = "version", []
        where = f"По версии голова в момент удара на {_range(lo, hi)} над {'ступенью' if sup > 0 else 'полом'} (расчёта брызг нет)."
    else:
        return None
    nums = {"aboveSupportLoMm": round(lo, 1), "aboveSupportHiMm": round(hi, 1), "bandLoMm": a, "bandHiMm": b}
    if hi >= a and lo <= b:
        how = ("так бывает, когда голова ударяется о пол или ступень при падении" if mech in FALLS
               else f"это высота головы {'сидящего' if mech == 'strike_sitting' else 'стоящего' if mech == 'strike_standing' else 'лежащего'}")
        return PhysicsCheck(id="head_height", label="Высота головы при ударе", status="supported", basis=basis,
                            reason=f"{where} Механизм «{what}»: {how} ({_range(a, b)}).", sourceIds=src, numbers=nums)
    if mech in FALLS:
        edge = _edge(case, x, z, lo + sup, hi + sup)
        if edge:
            nums["edgeMm"] = edge.maxMm[1]
            return PhysicsCheck(id="head_height", label="Высота головы при ударе", status="supported", basis=basis,
                                reason=f"{where} При падении голова может удариться о край: «{edge.label}» на высоте {_m(edge.maxMm[1])}.",
                                sourceIds=src, numbers=nums)
    alt = ("у сидящего (0,85–1,40 м) или стоящего (1,30–1,85 м)" if lo >= 600 else
           "у лежащего или падающего — у пола" if hi < 600 else "у стоящего")
    expl = ("При падении голова бьётся о пол или ступень (центр головы не выше 0,35 м над опорой) либо о край мебели — "
            "края на такой высоте рядом нет." if mech in FALLS else f"Для механизма «{what}» голова должна быть на {_range(a, b)}.")
    return PhysicsCheck(id="head_height", label="Высота головы при ударе", status="contradicted", basis=basis,
                        reason=f"{where} {expl} Такое положение головы — {alt}.", sourceIds=src, numbers=nums)


def _check_cause(case: Case, mech: str, ev: _Event, plan: dict) -> PhysicsCheck | None:
    label = "Причина падения"
    if mech == "fall_from_height":
        if plan.get("causeId"):
            return PhysicsCheck(id="fall_cause", label=label, status="supported", basis="version",
                                reason=f"Рядом с местом удара — «{plan['causeLabel']}»: ступенька на высоте ~{_m(plan['supportMm'])}, "
                                       "с неё можно потерять равновесие, потянувшись вверх.",
                                sourceIds=[plan["causeId"]], numbers={"supportMm": plan["supportMm"]})
        return PhysicsCheck(id="fall_cause", label=label, status="contradicted", basis="version",
                            reason="Версия говорит о падении с высоты, но в пределах 2,5 м от места удара нет стремянки или уступа.")
    if mech == "misstep":
        if plan.get("riseMm"):
            return PhysicsCheck(id="fall_cause", label=label, status="supported", basis="version",
                                reason=f"Место удара у ступеней (подъём {_m(plan['riseMm'])}, проступь {_m(plan['runMm'])}): "
                                       "на спуске нога может соскользнуть с края или промахнуться мимо ступени.",
                                numbers={"riseMm": plan["riseMm"], "runMm": plan["runMm"]})
        return PhysicsCheck(id="fall_cause", label=label, status="contradicted", basis="version",
                            reason="Версия говорит, что человек оступился на ступенях, но ступеней у места удара нет.")
    if mech == "trip":
        if plan.get("causeId"):
            return PhysicsCheck(id="fall_cause", label=label, status="supported", basis="version",
                                reason=f"Споткнуться есть обо что: «{plan['causeLabel']}» у места падения. "
                                       "Стоит проверить, лежал ли предмет там до события.",
                                sourceIds=[plan["causeId"]])
        return PhysicsCheck(id="fall_cause", label=label, status="unknown", basis="version",
                            reason="В деле нет предмета, о который можно споткнуться у места падения: нужен осмотр пола и обуви.")
    if mech == "slip":
        floor = case.scene.floor if case.scene else None
        hint = {"tile": " Пол — плитка: мокрая плитка очень скользкая.", "linoleum": " Пол — линолеум: скользкий, если мокрый.",
                "parquet": " Пол — паркет: скользит в основном от воды или воска.", "concrete": " Пол — бетон: скользит редко."}.get(floor or "", "")
        return PhysicsCheck(id="fall_cause", label=label, status="unknown", basis="version",
                            reason="Поскользнуться — на чём? В деле скольжение ничем не подтверждено: нужен осмотр пола "
                                   "(влага, следы скольжения) и подошв." + hint)
    if mech == "push":
        if plan.get("riseMm"):
            return PhysicsCheck(id="fall_cause", label=label, status="supported", basis="version",
                                reason="Толчок на лестнице: шаг вперёд приходится на ступень ниже, равновесие не восстановить — падение вниз по маршу.")
        return PhysicsCheck(id="fall_cause", label=label, status="unknown", basis="version",
                            reason="Толчок по ровному полу обычно гасится шагом вперёд. Упасть можно от сильного толчка "
                                   "или если шаг упёрся в препятствие; версия не говорит, что было.")
    if mech == "collapse":
        return PhysicsCheck(id="fall_cause", label=label, status="unknown", basis="version",
                            reason="Версия предполагает потерю сознания без внешней причины: это проверяет судебно-медицинская экспертиза.")
    return None


def _check_reach(case: Case, mech: str, ev: _Event, plan: dict, origins: dict[str, BpaResult]) -> PhysicsCheck | None:
    heads = _evidence_heads(case, ev, origins)
    if heads:
        pid, r = heads[0]
        hx, hz, basis, src = r.medianMm[0], r.medianMm[2], "evidence", [pid]
        whose = f"источник брызг {pid}"
    elif ev.head:
        hx, hz, basis, src = ev.head[0], ev.head[2], "version", []
        whose = "место удара по версии"
    else:
        return None
    label = "Досягаемость"
    if mech in STRIKES:
        ok = _free_near(case, hx, hz, ATTACKER_REACH)
        if not ok:
            return PhysicsCheck(id="reach", label=label, status="contradicted", basis=basis, sourceIds=src,
                                reason=f"Рядом с точкой удара ({whose}) нет свободного места, где мог бы стоять нападающий.")
        seat = None
        if mech == "strike_sitting":
            seat = next((f for f in case.furniture if f.model in ("chair", "bench")
                         and _rect_dist(_foot(f), hx, hz) <= SEAT_NEAR), None)
            if seat is None:
                return PhysicsCheck(id="reach", label=label, status="unknown", basis=basis, sourceIds=src,
                                    reason="Голова на высоте сидящего, но сесть рядом не на что: ни стула, ни скамьи в 0,9 м.")
        tail = f" Сиденье рядом: «{seat.label}»." if seat else ""
        return PhysicsCheck(id="reach", label=label, status="supported", basis=basis, sourceIds=src,
                            reason=f"У точки удара ({whose}) есть где встать нападающему: в пределах длины руки с предметом ({_m(ATTACKER_REACH)}).{tail}")
    rr = plan.get("reachRangeMm")
    rect, what = plan.get("causeRectMm"), plan.get("causeLabel")
    if not rr or not rect:
        return None
    # опора — место (прямоугольник), а не точка: где именно стоял, неизвестно. Расстояние до точки удара — от
    # ближайшего края места до дальнего угла; версия достаёт, если этот промежуток пересекает досягаемость головы
    d = _rect_dist(rect, hx, hz)
    far = _rect_far(rect, hx, hz)
    nums = {"distanceMm": round(d, 1), "distanceMaxMm": round(far, 1), "reachMinMm": round(rr[0], 1), "reachMaxMm": round(rr[1], 1)}
    mech_l = MECHANISM_LABEL[mech]
    fit = reach_fit(d, far, rr)
    if fit == "too_far":
        return PhysicsCheck(id="reach", label=label, status="contradicted", basis=basis, sourceIds=src, numbers=nums,
                            reason=f"От «{what}» до точки удара ({whose}) не меньше {_m(d)}, а при механизме «{mech_l}» "
                                   f"голова оказывается не дальше {_m(rr[1])} от опоры. Удар головы там, где он был, этим падением не объяснить.")
    if fit == "too_near":
        return PhysicsCheck(id="reach", label=label, status="contradicted", basis=basis, sourceIds=src, numbers=nums,
                            reason=f"От «{what}» до точки удара ({whose}) не больше {_m(far)}, а при механизме «{mech_l}» "
                                   f"голова оказывается дальше — в {_range(*rr)} от опоры. Удар головы там, где он был, этим падением не объяснить.")
    if fit == "fits":
        return PhysicsCheck(id="reach", label=label, status="supported", basis=basis, sourceIds=src, numbers=nums,
                            reason=f"От «{what}» до точки удара ({whose}) {_m(d)}: при механизме «{mech_l}» "
                                   f"голова оказывается в {_range(*rr)} от опоры — достаёт.")
    return PhysicsCheck(id="reach", label=label, status="supported", basis=basis, sourceIds=src, numbers=nums,
                        reason=f"От «{what}» до точки удара ({whose}) {_range(d, far)} — смотря где именно стоял. При механизме "
                               f"«{mech_l}» голова оказывается в {_range(*rr)} от опоры — достаёт, если стоял в дальней части места.")


def _check_transport(case: Case, mech: str, ev: _Event, plan: dict, model: ph.FallModel | None) -> PhysicsCheck | None:
    found = _found(case, ev.victim)
    if not found or not ev.head:
        return None
    rect = _place_rect(case, found.placeId)
    if not rect:
        return None
    label = "Перемещение тела"
    hx, hy, hz = ev.head
    d = _rect_dist(rect, hx, hz)
    src = [found.id]
    nums = {"distanceMm": round(d, 1)}
    if d < 1:
        return PhysicsCheck(id="transport", label=label, status="supported", basis="version", sourceIds=src, numbers=nums,
                            reason="Нашли там же, где по версии был удар: перемещать тело не нужно.")
    fx, fz = _center(rect)
    drop = support_height(case, hx, hz) - support_height(case, fx, fz)
    stairs = _stairs(case, hx, hz)
    if drop > 300 and stairs:
        _, rise, run = stairs
        slope = math.atan2(rise, run)
        v0 = 0.5 * (model.com_speed if model else 3.0)
        length = d / math.cos(slope)
        s = ph.slide(v0, slope, ph.STAIRS_MU, length / 1000)
        plan["slideS"] = round(max(0.8, s.duration), 3)
        nums.update(slideMm=round(s.distance * 1000, 1), v0Ms=round(v0, 2))
        if not s.stops:
            speed = f"{v0:.1f}".replace(".", ",")
            return PhysicsCheck(id="transport", label=label, status="supported", basis="version", sourceIds=src, numbers=nums,
                                reason=f"Нашли ниже по лестнице, в {_m(d)} от места удара: после падения тело скатывается по ступеням "
                                       f"(наклон {math.degrees(slope):.0f}°, скорость после удара ~{speed} м/с) и доезжает до площадки.")
        return PhysicsCheck(id="transport", label=label, status="contradicted", basis="version", sourceIds=src, numbers=nums,
                            reason=f"Нашли ниже по лестнице, в {_m(d)}, но после падения тело остановится через ~{_m(s.distance * 1000)}.")
    if d <= SELF_MOVE:
        return PhysicsCheck(id="transport", label=label, status="supported", basis="version", sourceIds=src, numbers=nums,
                            reason=f"Нашли в {_m(d)} от места удара: на столько тело смещается само — длина корпуса и скольжение после падения.")
    explained = ev.drag_to == found.placeId or (ev.drag_to and _place_rect(case, ev.drag_to)
                                                and _rect_dist(_place_rect(case, ev.drag_to), fx, fz) < 1)
    if explained and (ev.attacker or ev.via):
        dr = ph.drag(d, case.scene.floor if case.scene else None)
        plan.update(dragS=round(dr.duration, 2), dragForceN=round(dr.force, 1), dragPulls=dr.pulls)
        nums.update(dragForceN=round(dr.force, 1), dragS=round(dr.duration, 2))
        ok = "одному взрослому по силам" if dr.feasible else "одному тяжело, вероятно, тащили вдвоём"
        return PhysicsCheck(id="transport", label=label, status="supported", basis="version", sourceIds=src, numbers=nums,
                            reason=f"Нашли в {_m(d)} от места удара. Версия объясняет: тело перетащили (капли от места удара туда, где нашли). "
                                   f"Волочение за плечи — ~{dr.duration:.0f} с, {_plural(dr.pulls, 'рывок', 'рывка', 'рывков')}, сила ~{dr.force:.0f} Н: {ok}.")
    who = "перетащили (тогда на полу мазки и следы волочения, капли по пути) или пострадавший прошёл сам"
    if not (ev.attacker or ev.via):
        who = "кроме самого пострадавшего, переместить тело некому: значит, он прошёл сам после удара — тогда по пути капли и следы ног"
    return PhysicsCheck(id="transport", label=label, status="unknown", basis="version", sourceIds=src, numbers=nums,
                        reason=f"Нашли в {_m(d)} от места удара по версии. По ровному полу тело само так далеко не смещается "
                               f"(после падения — не больше ~{_m(SELF_MOVE)}). Версия не говорит, как оно туда попало: {who}.")


# ---------------------------------------------------------------------------
# План события
# ---------------------------------------------------------------------------

def plan_event(case: Case, h: Hypothesis, origins: dict[str, BpaResult]) -> EventPlan:
    ev = _event(case, h, origins)
    # Место, взятое по уликам, — только чтобы сцене было где разыграть событие. Механизм и проверки судят по словам
    # версии: молчание версии о месте не делает её ни согласной с уликами, ни противоречащей им.
    said = replace(ev, head=None, impact_place=None, pattern=None, head_fits=False, posture=None) if ev.place_inferred else ev
    mech = h.mechanism or infer_mechanism(case, said)
    plan: dict = {}
    model: ph.FallModel | None = None
    notes: list[str] = []
    phases: list[PhysicsPhase] = []
    curves: dict[str, list[float]] = {}
    x, z = (ev.head[0], ev.head[2]) if ev.head else (None, None)
    if mech in FALLS and ev.head:
        kw: dict = {}
        if mech == "fall_from_height":
            lad = _ladder(case, x, z)
            if lad:
                plan.update(causeId=lad[0], causeLabel=lad[1], causeRectMm=lad[2], supportMm=lad[3])
                kw["support_mm"] = lad[3]
        stairs = _stairs(case, x, z) if mech in ("misstep", "push", "trip") else None
        if stairs:
            near, rise, run = stairs
            plan.update(riseMm=rise, runMm=run)
            sup = support_height(case, x, z)
            kw.update(rise_mm=rise, run_mm=run, depth_mm=max(rise, sup + 4 * rise))
            if mech == "misstep":
                rect = [min(f.minMm[0] for f in near), min(f.minMm[2] for f in near),
                        max(f.maxMm[0] for f in near), max(f.maxMm[2] for f in near)]
                plan.update(causeId=near[0].id, causeLabel="ступени", causeRectMm=rect)
        if mech == "misstep":
            # голова на ступени — оступился назад и съехал; голова ниже марша — упал вперёд вниз
            kw["backward"] = support_height(case, x, z) > 0
            plan["backward"] = kw["backward"]
        else:
            plan["backward"] = mech in ("slip", "fall_from_height")
        if mech == "trip":
            obs = _obstacle(case, x, z)
            if obs:
                plan.update(causeId=obs[0], causeLabel=obs[1], causeRectMm=obs[2])
        if mech == "push" and ev.attacker:
            pr = next((p.claim for p in h.predictions if p.expect and p.claim.kind in ("at", "sometime", "throughout")
                       and p.claim.objectId == ev.attacker), None)
            rect = _place_rect(case, pr.placeId) if pr else None
            if rect:
                who = case.get("objects", ev.attacker)
                plan.update(causeRectMm=rect, causeLabel=f"место {who.label.split(',')[0]} по версии")
        model = ph.fall_model(mech, **kw)
        phases = [PhysicsPhase(kind=p.kind, label=p.label, durationS=round(p.duration, 3)) for p in model.phases]
        curves = model.curves
        notes += model.notes
        plan.update(headSpeedMs=round(model.head_speed, 2), comSpeedMs=round(model.com_speed, 2),
                    params={k: round(v, 4) for k, v in model.numbers.items()},
                    reachMm=round(model.reach * 1000, 1),
                    reachRangeMm=[round(model.reach_range[0] * 1000, 1), round(model.reach_range[1] * 1000, 1)])
    elif mech in STRIKES:
        weapon = case.get("objects", ev.weapon)
        st = ph.strike(560.0 if weapon else 0.0)
        plan.update(strikeWindupS=st.windup, strikeBlowS=st.blow, strikeRecoverS=st.recover, blows=st.blows)
        notes.append("Брызги от удара появляются, когда на месте удара уже есть кровь: ударов было не меньше двух.")
        if mech == "strike_sitting" and ev.head:
            lean0, drop, desk = _slump_geometry(case, ev.head)
            sw = ph.slump(lean0, drop)
            phases = [PhysicsPhase(kind="slump", label="валится на стол" if desk else "оседает", durationS=round(sw.duration, 3))]
            curves = {"slump": sw.progress()}
            plan["params"] = {"slumpStartRad": round(lean0, 4), "slumpEndRad": round(sw.theta_end, 4),
                              "deskTopMm": desk.maxMm[1] if desk else 0.0}
        elif mech == "strike_standing":
            model = ph.fall_model("collapse")
            phases = [PhysicsPhase(kind=p.kind, label=p.label, durationS=round(p.duration, 3)) for p in model.phases]
            curves = model.curves
            notes += model.notes
            plan.update(headSpeedMs=round(model.head_speed, 2), comSpeedMs=round(model.com_speed, 2),
                        params={k: round(v, 4) for k, v in model.numbers.items()})
    if ev.place_inferred and ev.impact_place:
        where = case.get("places", ev.impact_place)
        notes.insert(0, f"Где был удар, версия точно не говорит: место — «{where.label if where else ev.impact_place}» "
                        f"по расчёту брызг {ev.pattern}.")
    checks: list[PhysicsCheck] = []
    if mech:
        for c in (_check_head(case, mech, said, origins), _check_cause(case, mech, said, plan),
                  _check_reach(case, mech, said, plan, origins), _check_transport(case, mech, said, plan, model)):
            if c:
                checks.append(c)
    verdict = ("inconsistent" if any(c.status == "contradicted" for c in checks)
               else "gaps" if not checks or any(c.status == "unknown" for c in checks) else "consistent")
    label = MECHANISM_LABEL.get(mech or "", "механизм не определён: версия не называет, где был удар")
    bad = [c.label.lower() for c in checks if c.status == "contradicted"]
    gaps = [c.label.lower() for c in checks if c.status == "unknown"]
    summary = (f"{label}: " + ("физически не согласуется — " + ", ".join(bad) if bad else
                               "физически возможно" + (", но не хватает данных — " + ", ".join(gaps) if gaps else "")))
    return EventPlan(
        hypothesisId=h.id, mechanism=mech, mechanismLabel=label, explicit=h.mechanism is not None,
        victimId=ev.victim, attackerId=ev.attacker, viaOpeningId=ev.via, weaponId=ev.weapon,
        impactPlaceId=ev.impact_place, headMm=[round(v, 1) for v in ev.head] if ev.head else None,
        headFromEvidence=ev.head_fits, posture=ev.posture, phases=phases, curves=curves, notes=notes,
        checks=checks, verdict=verdict, summary=summary, **plan,
    )


def origins_of(case: Case) -> dict[str, BpaResult]:
    """Точки происхождения брызг удара по расчёту эксперта (детерминированно, с кэшем)."""
    from backend.experts.bpa import solve_origin

    out = {}
    for p in case.patterns:
        if p.kind != "impact":
            continue
        try:
            out[p.id] = solve_origin(case, p.id)
        except (ValueError, KeyError):
            continue
    return out


def build_report(case: Case, hypotheses: list[Hypothesis], origins: dict[str, BpaResult] | None = None) -> PhysicsReport:
    origins = origins_of(case) if origins is None else origins
    facts = [head_fact(case, pid, r) for pid, r in origins.items()]
    return PhysicsReport(plans=[plan_event(case, h, origins) for h in hypotheses], facts=facts)
