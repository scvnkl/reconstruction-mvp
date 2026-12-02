#!/usr/bin/env python3
"""Быстрая проверка файла дела без зависимостей (только стандартная библиотека).

Ловит то, на чём чаще всего ломаются данные, которые заполняют люди и лёгкие модели:
повторяющиеся ID, ссылки в никуда, циклы в иерархии мест, пересекающиеся соседние зоны,
время вне сцены, неправильный базис поверхностей.

  python tools/check_case.py cases/lab-305/case.json
  python tools/check_case.py examples/workshop.json      # дело формата v1 тоже читается

Код выхода 0 — ошибок нет (предупреждения допустимы), 1 — есть ошибки.
Полная валидация типов — в contracts/models.py (задание 01); этот скрипт её не заменяет.
"""
from __future__ import annotations

import json
import math
import sys
from pathlib import Path

COLLECTIONS = ["objects", "places", "checkpoints", "configs", "openings", "measures", "sources",
               "observations", "surfaces", "patterns", "stains", "samples", "labResults",
               "statements", "furniture"]
CLAIM_KINDS = {"at", "throughout", "sometime", "clearance", "no_entry",
               "blood_origin", "drip_direction", "substance_present", "presumptive_test"}


def main(path: str) -> int:
    case = json.loads(Path(path).read_text(encoding="utf-8"))
    errors: list[str] = []
    warnings: list[str] = []
    err, warn = errors.append, warnings.append

    version = case.get("schemaVersion")
    if version not in (1, 2):
        err(f"schemaVersion должен быть 1 или 2, а не {version!r}")

    ids: dict[str, str] = {}
    by: dict[str, dict[str, dict]] = {}
    for coll in COLLECTIONS:
        by[coll] = {}
        for item in case.get(coll, []):
            iid = item.get("id")
            if not iid:
                err(f"{coll}: элемент без id: {item}")
                continue
            if iid in ids:
                err(f"id {iid!r} повторяется ({ids[iid]} и {coll})")
            ids[iid] = coll
            by[coll][iid] = item

    def ref(where: str, value, *colls: str, nullable: bool = False):
        if value is None:
            if not nullable:
                err(f"{where}: пустая ссылка")
            return
        if not any(value in by[c] for c in colls):
            err(f"{where}: {value!r} не найден в {', '.join(colls)}")

    duration = case.get("durationS")

    def time_ok(where: str, t):
        if t is None:
            return
        if not isinstance(t, int) or t < 0:
            err(f"{where}: время должно быть целым числом секунд ≥ 0, а не {t!r}")
        elif duration is not None and t > duration:
            err(f"{where}: время {t} за пределами сцены ({duration} с)")

    # Места: иерархия и зоны
    for pid, p in by["places"].items():
        ref(f"places/{pid}.parentId", p.get("parentId"), "places", nullable=True)
        seen, cur = set(), p
        while cur.get("parentId"):
            if cur["id"] in seen:
                err(f"places/{pid}: цикл в иерархии мест")
                break
            seen.add(cur["id"])
            cur = by["places"].get(cur["parentId"], {})
        rect = p.get("rectMm")
        if rect is not None and (len(rect) != 4 or rect[0] >= rect[2] or rect[1] >= rect[3]):
            err(f"places/{pid}.rectMm: ожидается [x0, z0, x1, z1] с x0 < x1 и z0 < z1")
    siblings: dict[str | None, list[dict]] = {}
    for p in by["places"].values():
        if p.get("rectMm"):
            siblings.setdefault(p.get("parentId"), []).append(p)
    for group in siblings.values():
        for i, a in enumerate(group):
            for b in group[i + 1:]:
                ra, rb = a["rectMm"], b["rectMm"]
                if ra[0] < rb[2] and rb[0] < ra[2] and ra[1] < rb[3] and rb[1] < ra[3]:
                    err(f"соседние зоны {a['id']} и {b['id']} пересекаются: зоны одного уровня должны быть взаимоисключающими")

    for cid, c in by["checkpoints"].items():
        ref(f"checkpoints/{cid}.placeId", c.get("placeId"), "places")
    for cid, c in by["configs"].items():
        ref(f"configs/{cid}.objectId", c.get("objectId"), "objects", nullable=True)
    for mid, m in by["measures"].items():
        ref(f"measures/{mid}.targetId", m.get("targetId"), "configs", "openings")
        ref(f"measures/{mid}.sourceId", m.get("sourceId"), "sources")
        if m.get("valueMm", 0) <= 0:
            err(f"measures/{mid}: значение должно быть положительным")
        if m.get("errorMm", 0) < 0:
            err(f"measures/{mid}: допуск не может быть отрицательным")
    for sid, s in by["sources"].items():
        w = s.get("reliabilityWeight", 1.0)
        if not 0 < w <= 1:
            err(f"sources/{sid}.reliabilityWeight должен быть в (0, 1]")
        if version == 2 and s.get("asset") is None and s.get("type") not in ("statement", "reference"):
            warn(f"sources/{sid}: оригинал ещё не прикреплён")
    for oid, o in by["observations"].items():
        ref(f"observations/{oid}.objectId", o.get("objectId"), "objects")
        ref(f"observations/{oid}.placeId", o.get("placeId"), "places")
        ref(f"observations/{oid}.sourceId", o.get("sourceId"), "sources")
        time_ok(f"observations/{oid}.t", o.get("t"))
        if o.get("checkpointId"):
            ref(f"observations/{oid}.checkpointId", o["checkpointId"], "checkpoints")
            if o.get("direction") not in ("in", "out"):
                err(f"observations/{oid}: для прохода через checkpoint нужен direction in|out")

    # Поверхности, узоры, пятна
    for sid, s in by["surfaces"].items():
        try:
            n, up, right = (s["normal"], s["up"], s["right"])
            norm = lambda v: math.sqrt(sum(x * x for x in v))  # noqa: E731
            dot = lambda a, b: sum(x * y for x, y in zip(a, b))  # noqa: E731
            cross = [up[1] * n[2] - up[2] * n[1], up[2] * n[0] - up[0] * n[2], up[0] * n[1] - up[1] * n[0]]
            if any(abs(norm(v) - 1) > 1e-6 for v in (n, up, right)):
                err(f"surfaces/{sid}: векторы должны быть единичными")
            if abs(dot(n, up)) > 1e-6 or abs(dot(n, right)) > 1e-6 or abs(dot(up, right)) > 1e-6:
                err(f"surfaces/{sid}: базис не ортогонален")
            if any(abs(a - b) > 1e-6 for a, b in zip(cross, right)):
                err(f"surfaces/{sid}: должно быть right = up × normal")
        except (KeyError, TypeError):
            err(f"surfaces/{sid}: нужны normal, up, right")
    for pid, p in by["patterns"].items():
        ref(f"patterns/{pid}.surfaceId", p.get("surfaceId"), "surfaces")
        ref(f"patterns/{pid}.sourceId", p.get("sourceId"), "sources")
        if p.get("kind") not in ("impact", "drip_trail"):
            err(f"patterns/{pid}.kind должен быть impact или drip_trail")
        count = sum(1 for s in by["stains"].values() if s.get("patternId") == pid and s.get("reviewed", True))
        if p.get("kind") == "impact" and count < 3:
            err(f"patterns/{pid}: для области происхождения нужно ≥ 3 проверенных пятна, сейчас {count}")
    for sid, s in by["stains"].items():
        ref(f"stains/{sid}.patternId", s.get("patternId"), "patterns")
        ref(f"stains/{sid}.surfaceId", s.get("surfaceId"), "surfaces")
        ref(f"stains/{sid}.sourceId", s.get("sourceId"), "sources")
        w, l = s.get("widthMm", 0), s.get("lengthMm", 0)
        if w <= 0 or l <= 0:
            err(f"stains/{sid}: ширина и длина должны быть положительными")
        elif w > l:
            err(f"stains/{sid}: ширина больше длины — перепутаны оси эллипса")
        surf = by["surfaces"].get(s.get("surfaceId"))
        if surf and s.get("positionMm"):
            off = [a - b for a, b in zip(s["positionMm"], surf["originMm"])]
            if abs(sum(a * b for a, b in zip(off, surf["normal"]))) > 1e-3:
                err(f"stains/{sid}: точка не лежит на поверхности {surf['id']}")
        pat = by["patterns"].get(s.get("patternId"))
        if pat and pat.get("surfaceId") != s.get("surfaceId"):
            err(f"stains/{sid}: поверхность пятна не совпадает с поверхностью узора")

    # Химия
    for sid, s in by["samples"].items():
        ref(f"samples/{sid}.objectId", s.get("objectId"), "objects", nullable=True)
        ref(f"samples/{sid}.placeId", s.get("placeId"), "places", nullable=True)
    for rid, r in by["labResults"].items():
        ref(f"labResults/{rid}.sampleId", r.get("sampleId"), "samples")
        ref(f"labResults/{rid}.sourceId", r.get("sourceId"), "sources")
        if r.get("method") == "presumptive" and r.get("result") not in ("positive", "negative", "inconclusive"):
            err(f"labResults/{rid}: result должен быть positive | negative | inconclusive")
        if r.get("method") == "gcms":
            asset = Path(path).parent / r.get("spectrumAsset", "")
            if not asset.is_file():
                warn(f"labResults/{rid}: файл спектра {r.get('spectrumAsset')} ещё не создан (задание 03)")

    # Показания и доска
    for sid, s in by["statements"].items():
        ref(f"statements/{sid}.speakerId", s.get("speakerId"), "objects")
        ref(f"statements/{sid}.sourceId", s.get("sourceId"), "sources")
        if not s.get("text", "").strip():
            err(f"statements/{sid}: пустой текст")
    for th in case.get("board", {}).get("threads", []):
        for end in ("from", "to"):
            if th.get(end) not in ids:
                err(f"board/threads/{th.get('id')}.{end}: {th.get(end)!r} не найден среди ID дела")
        if th.get("origin") not in ("human", "algorithm", "ai"):
            err(f"board/threads/{th.get('id')}.origin должен быть human | algorithm | ai")
        if th.get("origin") == "ai" and th.get("status") == "confirmed" and not th.get("confirmedBy"):
            err(f"board/threads/{th.get('id')}: нить от ИИ может стать подтверждённой только с confirmedBy")

    for w in warnings:
        print(f"предупреждение: {w}")
    for e in errors:
        print(f"ОШИБКА: {e}")
    print(f"{path}: {len(ids)} объектов, ошибок {len(errors)}, предупреждений {len(warnings)}")
    return 1 if errors else 0


if __name__ == "__main__":
    if len(sys.argv) != 2:
        print(__doc__)
        sys.exit(2)
    sys.exit(main(sys.argv[1]))
