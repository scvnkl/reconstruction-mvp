"""Сборщик контекста: нити дают агентам материалы, но не прячут неудобные улики (docs/board.md).

Неподтверждённые нити (proposed, rejected), в том числе от ИИ, в контекст не входят: иначе модель кормила бы сама себя.
"""
from __future__ import annotations

import json
from collections import deque
from typing import Any

from contracts import Case, CaseState
from contracts.models import Thread
from contracts.timeutil import t_to_clock

SECTIONS = (
    "objects", "places", "statements", "sources", "observations", "patterns", "stains", "samples",
    "labResults", "measures", "openings", "configs", "checkpoints", "surfaces",
)


def confirmed_threads(case: Case, state: CaseState | None) -> list[Thread]:
    by_id = {t.id: t for t in case.board.threads}
    if state:
        by_id.update({t.id: t for t in state.threads})
    return [t for t in by_id.values() if t.status == "confirmed"]


def card(case: Case, item_id: str) -> dict[str, Any] | None:
    """Короткая карточка записи дела. Показания — дословно, время — и в секундах, и часами (считает сервер)."""
    found = case.index().get(item_id)
    if found is None:
        return None
    section, x = found
    if section == "objects":
        c: dict[str, Any] = {"kind": x.kind, "label": x.label}
        if x.pointMm:
            c["pointMm"] = x.pointMm
    elif section == "places":
        c = {"label": x.label, "parentId": x.parentId}
    elif section == "statements":
        c = {"speakerId": x.speakerId, "text": x.text}
    elif section == "sources":
        c = {"type": x.type, "label": x.label, "reliabilityWeight": x.reliabilityWeight}
        if x.caveat:
            c["caveat"] = x.caveat
    elif section == "observations":
        c = {"objectId": x.objectId, "placeId": x.placeId, "t": x.t, "sourceId": x.sourceId, "reviewed": x.reviewed}
        if x.t is not None:
            c["clock"] = t_to_clock(case, x.t)
        if x.checkpointId:
            c.update(checkpointId=x.checkpointId, direction=x.direction)
        if x.note:
            c["note"] = x.note
    elif section == "patterns":
        c = {"label": x.label, "kind": x.kind, "surfaceId": x.surfaceId, "stains": sum(1 for s in case.stains if s.patternId == x.id)}
    elif section == "samples":
        c = {"label": x.label, "objectId": x.objectId, "placeId": x.placeId}
    elif section == "labResults":
        c = {"sampleId": x.sampleId, "method": x.method, "reviewed": x.reviewed}
        if x.method == "presumptive":
            c.update(test=x.test, result=x.result)
    elif section == "measures":
        c = {"targetId": x.targetId, "kind": x.kind, "valueMm": x.valueMm, "errorMm": x.errorMm, "reviewed": x.reviewed}
    else:
        c = {"label": getattr(x, "label", x.id)}
    return {"id": item_id, "section": section, **c}


def _size(obj: Any) -> int:
    return len(json.dumps(obj, ensure_ascii=False, separators=(",", ":")))


def build_context(
    case: Case,
    state: CaseState | None,
    focus_ids: list[str],
    depth: int = 1,
    budget_chars: int = 6000,
    *,
    include_rest: bool = False,
    results: list[dict[str, Any]] | None = None,
    contradictions: list[dict[str, Any]] | None = None,
    physics: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """{cards, threads, omitted[, results, contradictions, physics]}.

    Порядок наполнения: focus → ближние по подтверждённым нитям (по слоям до depth) → остальное дело (include_rest).
    Карточки обрезаются по budget_chars; focus входит всегда. `results` (результаты экспертов) и `contradictions`
    (противоречия проверки показаний) не обрезаются и не зависят от нитей: детектив видит неудобные улики всегда.
    `physics` — что физика говорит по уликам без всякой версии (высота головы в момент удара и какие механизмы так могут).
    Версий (state.hypotheses) здесь нет никогда: улики детектив читает отдельно от предположений криминалиста.
    """
    threads = confirmed_threads(case, state)
    adj: dict[str, list[tuple[str, Thread]]] = {}
    for t in threads:
        adj.setdefault(t.from_, []).append((t.to, t))
        adj.setdefault(t.to, []).append((t.from_, t))

    focus = [f for f in dict.fromkeys(focus_ids) if f in case.index()]
    order: list[str] = list(focus)
    used_threads: dict[str, Thread] = {}
    frontier = deque((f, 0) for f in focus)
    seen = set(focus)
    while frontier:
        node, d = frontier.popleft()
        if d >= depth:
            continue
        for other, t in adj.get(node, []):
            used_threads[t.id] = t
            if other not in seen:
                seen.add(other)
                order.append(other)
                frontier.append((other, d + 1))

    candidates = list(order)
    if include_rest:
        for section in SECTIONS:
            for item in getattr(case, section):
                if item.id not in seen:
                    seen.add(item.id)
                    candidates.append(item.id)

    extra: dict[str, Any] = {}
    if results is not None:
        extra["results"] = results
    if contradictions is not None:
        extra["contradictions"] = contradictions
    if physics is not None:
        extra["physics"] = physics

    thread_cards = [{"from": t.from_, "to": t.to, "kind": t.kind, "note": t.note} for t in used_threads.values()]
    used = _size(thread_cards) + _size(extra)
    cards: list[dict[str, Any]] = []
    for i, item_id in enumerate(candidates):
        c = card(case, item_id)
        if c is None:
            continue
        size = _size(c)
        if item_id not in focus and used + size > budget_chars:
            continue
        cards.append(c)
        used += size
    return {"cards": cards, "threads": thread_cards, "omitted": len(candidates) - len(cards), **extra}
