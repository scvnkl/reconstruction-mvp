"""Нити, которые предлагает алгоритм (origin: algorithm). Считаются из дела при каждом чтении, детерминированно.

- derived_from: результат ← его материалы (проба → образец и материал, образец → предмет, узор → фото пятен,
  метка улики своего дела → материалы, на которых она видна). Это факт происхождения: сразу confirmed.
- same_place: предметы и образцы в одной зоне — confirmed.
- same_entity по соседству во времени: два наблюдения разных лиц в одной или соседних зонах здания
  с разницей не больше TIME_LINK_MAX_S. Только proposed: отождествить человека может только эксперт.

Решение человека по автонити хранится в state.json под тем же ID и перекрывает вычисленную нить.
"""
from __future__ import annotations

import hashlib
from itertools import combinations

from contracts import Case, Observation, Thread, t_to_clock

TIME_LINK_MAX_S = 180


def thread_id(kind: str, a: str, b: str) -> str:
    return "th_auto_" + hashlib.sha256(f"{kind}|{a}|{b}".encode()).hexdigest()[:10]


def _thread(kind: str, a: str, b: str, status: str, note: str) -> Thread:
    return Thread.model_validate({"id": thread_id(kind, a, b), "from": a, "to": b, "kind": kind,
                                  "origin": "algorithm", "status": status, "note": note})


def _label(case: Case, item_id: str) -> str:
    found = case.index().get(item_id)
    return getattr(found[1], "label", item_id) if found else item_id


# --- derived_from ---------------------------------------------------------------


def derived_threads(case: Case) -> list[Thread]:
    out: list[Thread] = []
    for lr in case.labResults:
        out.append(_thread("derived_from", lr.id, lr.sampleId, "confirmed", "результат получен по этому образцу"))
        out.append(_thread("derived_from", lr.id, lr.sourceId, "confirmed", "материал, в котором записан результат"))
    for s in case.samples:
        if s.objectId:
            out.append(_thread("derived_from", s.id, s.objectId, "confirmed", "образец взят с этого предмета"))
    for p in case.patterns:
        sources = dict.fromkeys(st.sourceId for st in case.stains if st.patternId == p.id and st.reviewed)
        for src in sources:
            out.append(_thread("derived_from", p.id, src, "confirmed", "пятна узора измерены по этому материалу"))
    for o in case.objects:
        for src in o.sourceIds:
            out.append(_thread("derived_from", o.id, src, "confirmed", "улика видна на этом материале (метка связана с ним)"))
    return out


# --- same_place -----------------------------------------------------------------


def _depth(case: Case, place_id: str) -> int:
    return len(case.place_ancestors(place_id))


def place_of_point(case: Case, point_mm: list[float]) -> str | None:
    """Самая вложенная зона, чей прямоугольник на полу содержит точку (X, Z)."""
    x, z = point_mm[0], point_mm[2]
    inside = [p for p in case.places if p.rectMm and p.rectMm[0] <= x <= p.rectMm[2] and p.rectMm[1] <= z <= p.rectMm[3]]
    if not inside:
        return None
    return max(inside, key=lambda p: (_depth(case, p.id), p.id)).id


def same_place_threads(case: Case, linked: set[frozenset[str]]) -> list[Thread]:
    groups: dict[str, list[str]] = {}
    for o in case.objects:
        if o.kind == "item" and o.pointMm:
            place = place_of_point(case, o.pointMm)
            if place:
                groups.setdefault(place, []).append(o.id)
    for s in case.samples:
        if s.placeId:
            groups.setdefault(s.placeId, []).append(s.id)
    out: list[Thread] = []
    for place, members in sorted(groups.items()):
        members = sorted(dict.fromkeys(members))
        for a, b in combinations(members, 2):
            if frozenset((a, b)) in linked:
                continue
            out.append(_thread("same_place", a, b, "confirmed", f"оба в зоне «{_label(case, place)}»"))
    return out


# --- соседство по времени → предложение отождествления ---------------------------------


def neighbours(case: Case, a: str, b: str) -> bool:
    """Одна зона, вложенные друг в друга или соседние (общий родитель). Зоны без родителя соседей не имеют."""
    if a == b:
        return True
    pa, pb = case.place_ancestors(a), case.place_ancestors(b)
    if a in pb or b in pa:
        return True
    parent_a = pa[1] if len(pa) > 1 else None
    parent_b = pb[1] if len(pb) > 1 else None
    return parent_a is not None and parent_a == parent_b


def _obs_text(case: Case, o: Observation) -> str:
    assert o.t is not None
    return f"{_label(case, o.objectId)}: {_label(case, o.placeId)}, {t_to_clock(case, o.t)} ({o.id})"


def time_link_threads(case: Case, max_gap_s: int = TIME_LINK_MAX_S) -> list[Thread]:
    persons = {o.id for o in case.objects if o.kind == "person"}
    obs = sorted((o for o in case.observations if o.reviewed and o.t is not None and o.objectId in persons),
                 key=lambda o: (o.t, o.id))
    out: dict[str, Thread] = {}
    for i, first in enumerate(obs):
        for second in obs[i + 1:]:
            assert first.t is not None and second.t is not None
            gap = second.t - first.t
            if gap > max_gap_s:
                break
            if first.objectId == second.objectId or not neighbours(case, first.placeId, second.placeId):
                continue
            a, b = sorted((second.objectId, first.objectId))
            tid = thread_id("same_entity", a, b)
            if tid in out:
                continue
            minutes = f"{gap // 60} мин {gap % 60} с" if gap % 60 else f"{gap // 60} мин"
            note = (f"Возможно, одно лицо: {_obs_text(case, first)} и {_obs_text(case, second)}; "
                    f"разница {minutes}. Отождествить может только эксперт.")
            out[tid] = Thread.model_validate({"id": tid, "from": second.objectId, "to": first.objectId,
                                              "kind": "same_entity", "origin": "algorithm", "status": "proposed",
                                              "note": note})
    return list(out.values())


def auto_threads(case: Case) -> list[Thread]:
    derived = derived_threads(case)
    linked = {frozenset((t.from_, t.to)) for t in [*case.board.threads, *derived]}
    taken = {t.id for t in case.board.threads} | set(case.index())
    out = []
    for t in [*derived, *same_place_threads(case, linked), *time_link_threads(case)]:
        if t.id not in taken:
            taken.add(t.id)
            out.append(t)
    return out
