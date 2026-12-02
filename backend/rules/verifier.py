"""Детерминированная проверка утверждений по материалам дела.

Для unknown в sourceIds входят материалы, объясняющие неопределённость.
Если таких материалов нет, возвращается пустой список.
"""
from __future__ import annotations

from collections import Counter, defaultdict
from dataclasses import dataclass, field
from itertools import combinations
from math import atan2, degrees
from typing import Protocol

from backend.experts import bpa, chem
from backend.rules import thresholds
from backend.rules.places import centroid, relation
from contracts import BpaResult, Case, ChemMatch, DripResult, Result, t_to_clock
from contracts.models import Claim, PresumptiveResult, PresumptiveTest


@dataclass
class RuleContext:
    """Предвычисленные результаты экспертов для одного снимка дела."""
    bpa: dict[str, BpaResult] = field(default_factory=dict)
    drips: dict[str, DripResult] = field(default_factory=dict)
    chem: dict[str, ChemMatch] = field(default_factory=dict)


class ExpertContext(Protocol):
    """Результаты для текущего дела, предоставленные вызывающим кодом."""
    def bpa(self, pattern_id: str) -> BpaResult | None: ...
    def drip(self, pattern_id: str) -> DripResult | None: ...
    def substance_score(self, sample_id: str, substance_id: str) -> float | None: ...
    def presumptive(self, sample_id: str, test: PresumptiveTest) -> PresumptiveResult | None: ...


class _Experts:
    """Адаптер штатных модулей 02/03 и ранее вычисленных результатов."""
    def __init__(self, case, cache):
        self.case = case
        self.cache = cache

    def bpa(self, pattern_id):
        if pattern_id not in self.cache.bpa:
            self.cache.bpa[pattern_id] = bpa.solve_origin(self.case, pattern_id)
        return self.cache.bpa[pattern_id]

    def drip(self, pattern_id):
        if pattern_id not in self.cache.drips:
            self.cache.drips[pattern_id] = bpa.drip_direction(self.case, pattern_id)
        return self.cache.drips[pattern_id]

    def substance_score(self, sample_id, substance_id):
        match = self.cache.chem.get(sample_id)
        if match:
            for hit in match.hits:
                if hit.substanceId == substance_id:
                    return hit.score
        lookup = getattr(chem, "substance_score", None)
        return lookup(self.case, sample_id, substance_id) if lookup else None

    def presumptive(self, sample_id, test):
        return chem.presumptive(self.case, sample_id, test)


def _result(status, reason, records=(), **details):
    return Result(status=status, reason=reason,
                  sourceIds=list(dict.fromkeys(record.sourceId for record in records)), details=details)


def _observations(case, claim):
    start, end = (claim.t, claim.t) if claim.kind == "at" else (claim.from_, claim.to)
    eligible = [obs for obs in case.observations
                if obs.reviewed and obs.t is not None and start <= obs.t <= end]
    if claim.kind == "no_entry":
        entries = [obs for obs in eligible if obs.checkpointId == claim.checkpointId and obs.direction == "in"]
        if entries:
            return _result("contradicted", "Журнал фиксирует вход через указанный пункт в этом интервале.", entries)
        return _result("unknown", "Отсутствие записи о входе не доказывает отсутствие прохода.")

    labels = {p.id: p.label for p in case.places}
    if claim.placeId not in labels:
        return _result("unknown", "Указанная зона отсутствует в деле.")
    by_time = defaultdict(list)
    by_relation = defaultdict(list)
    for obs in eligible:
        if obs.objectId == claim.objectId:
            by_time[obs.t].append(obs)
            by_relation[relation(case, obs.placeId, claim.placeId)].append(obs)

    if claim.kind in ("at", "throughout"):
        conflicts = []
        for observations in by_time.values():
            for a, b in combinations(observations, 2):
                if relation(case, a.placeId, b.placeId) == "disjoint":
                    conflicts.extend((a, b))
        if conflicts:
            return _result("source_conflict", "В один момент источники указывают несовместимые места.", conflicts)
        outside = by_relation["disjoint"]
        if outside:
            first = outside[0]
            time = t_to_clock(case, first.t)
            return _result("contradicted", f"В {time} объект зафиксирован в зоне „{labels[first.placeId]}“, "
                           f"вне зоны „{labels[claim.placeId]}“. Для опровержения достаточно одной отметки.", outside)

    inside = by_relation["inside"]
    coarse = by_relation["coarser"]
    if inside:
        if claim.kind == "throughout":
            return _result("unknown", "Отдельные моменты не доказывают непрерывное пребывание.", inside + coarse)
        return _result("supported", f"Есть наблюдение внутри зоны „{labels[claim.placeId]}“.", inside)
    if coarse:
        zones = ", ".join(dict.fromkeys(f"„{labels[obs.placeId]}“" for obs in coarse))
        return _result("unknown", f"Есть только наблюдение в зоне {zones}, точнее не известно.", coarse)
    return _result("unknown", "Нет наблюдения, устанавливающего присутствие в указанном месте.")


def _clearance(case, claim):
    if not claim.conditionsConfirmed:
        return _result("unknown", "Условия измерения проёма не подтверждены.")
    measures = [m for m in case.measures if m.reviewed and m.targetId in (claim.configId, claim.openingId)]
    counts = Counter((m.targetId, m.kind) for m in measures)
    conflicts = [m.id for m in measures if counts[m.targetId, m.kind] > 1]
    if conflicts:
        return _result("unknown", "Есть несколько проверенных замеров одной величины.",
                       measures, conflictingMeasureIds=conflicts)
    loads = [m for m in measures if m.targetId == claim.configId]
    openings = [m for m in measures if m.targetId == claim.openingId]
    if not loads or not openings:
        return _result("unknown", "Для расчёта нужны проверенные замеры конфигурации и проёма.")
    compatible = {("height", "clear_height"), ("min_size", "clear_size")}
    pairs = [(load, opening) for load in loads for opening in openings if (load.kind, opening.kind) in compatible]
    if len(pairs) != 1:
        return _result("unknown", "Нельзя однозначно выбрать сопоставимую пару величин.", measures)
    load, opening = pairs[0]
    gap = [(opening.valueMm - opening.errorMm) - (load.valueMm + load.errorMm),
           (opening.valueMm + opening.errorMm) - (load.valueMm - load.errorMm)]
    if gap[0] > 0:
        status, reason = "clearance_available", "Даже нижняя граница зазора положительна."
    elif gap[1] < 0:
        status, reason = "contradicted", "Даже верхняя граница зазора отрицательна."
    else:
        status, reason = "unknown", "С учётом погрешности диапазон зазора включает ноль."
    return _result(status, reason, (opening, load), gapMm=gap)


def _origin(case, claim, expert, stains):
    if len(stains) < 3:
        return _result("unknown", "Для расчёта нужны три проверенных пятна.", stains)
    data = expert.bpa(claim.patternId)
    if data is None:
        return _result("unknown", "Отсутствует результат эксперта по узору.", stains)
    used = [s for s in stains if s.id in data.stainIds]
    if len(used) < 3 or data.conditionNumber > thresholds.MAX_CONDITION:
        return _result("unknown", "Число пригодных пятен или обусловленность не позволяют оценить область.", used)
    lo, hi = data.heightRangeMm
    lower, upper = claim.heightMm
    inside = lower <= lo and hi <= upper
    outside = hi < lower or lo > upper
    if claim.placeId is not None:
        place = next((p for p in case.places if p.id == claim.placeId), None)
        if place and place.rectMm:
            x0, z0, x1, z1 = place.rectMm
            inside = inside and x0 <= data.medianMm[0] <= x1 and z0 <= data.medianMm[2] <= z1
            outside = outside or (data.p95Mm[0] < x0 or data.p5Mm[0] > x1
                                  or data.p95Mm[2] < z0 or data.p5Mm[2] > z1)
        else:
            inside = False
    details = dict(heightRangeMm=[lo, hi], percentiles=list(thresholds.PERCENTILES))
    if outside:
        return _result("contradicted", "Расчётная область отделена от заявленной зоны или высоты.", used, **details)
    if inside:
        return _result("supported", "Положение и интервал высоты соответствуют указанным условиям.", used, **details)
    return _result("unknown", "Границы зоны или интервал высоты не дают однозначного вывода.", used, **details)


def _direction(case, claim, expert, stains):
    data = expert.drip(claim.patternId)
    if data is None:
        return _result("unknown", "Отсутствует оценка направления.", stains)
    used = [s for s in stains if s.id in data.stainIds]
    places = {p.id: p for p in case.places}
    start = centroid(places.get(claim.fromPlaceId))
    end = centroid(places.get(claim.toPlaceId))
    details = dict(resultantLength=data.resultantLength)
    if not used or start is None or end is None or start == end or not any(data.directionXZ):
        return _result("unknown", "Недостаточно данных для сравнения направлений.", used, **details)
    ax, az = data.directionXZ
    bx, bz = end[0] - start[0], end[1] - start[1]
    angle = degrees(atan2(abs(ax * bz - az * bx), ax * bx + az * bz))
    details["angleDeg"] = angle
    if data.resultantLength >= thresholds.MIN_RESULTANT:
        if angle <= thresholds.ALIGNED_DEG + 1e-12:
            return _result("supported", "Направление согласуется с переходом между зонами.", used, **details)
        if angle >= thresholds.OPPOSED_DEG - 1e-12:
            return _result("contradicted", "Направление отклоняется от заявленного на прямой угол или больше.", used, **details)
    return _result("unknown", "Разброс или угол отклонения не дают однозначного вывода.", used, **details)


def _chemistry(claim, expert, labs):
    if claim.kind == "substance_present":
        records = labs
        if len(records) != 1:
            return _result("unknown", "Нужен один проверенный спектр образца.", records)
        score = expert.substance_score(claim.sampleId, claim.substanceId)
        if score is None:
            return _result("unknown", "Нет оценки сходства с указанным веществом.", records)
        if score >= thresholds.MATCH:
            return _result("supported", "Сходство достигает порога совпадения.", records, score=score)
        if score < thresholds.POSSIBLE:
            return _result("contradicted", "Вещество не обнаружено этим методом.", records, score=score)
        return _result("unknown", "Сходство находится в промежуточном диапазоне.", records, score=score)

    data = expert.presumptive(claim.sampleId, claim.test)
    if data is None:
        return _result("unknown", "Нет результата предварительной пробы.", labs)
    records = [lab for lab in labs if lab.id in data.labResultIds]
    status, reason = {
        "positive": ("supported", "Зарегистрирована положительная предварительная проба."),
        "negative": ("contradicted", "Зарегистрирована отрицательная предварительная проба."),
        "conflict": ("source_conflict", "Проверенные результаты одной пробы расходятся."),
        "inconclusive": ("unknown", "Предварительная проба дала неопределённый результат."),
        "none": ("unknown", "Нет проверенного результата для этой пробы."),
    }[data.result]
    return _result(status, reason, records)


def check_claim(case: Case, claim: Claim, ctx: RuleContext | ExpertContext | None = None) -> Result:
    """Проверить утверждение и связать вывод с определившими его материалами."""
    if claim.kind in ("at", "throughout", "sometime", "no_entry"):
        return _observations(case, claim)
    if claim.kind == "clearance":
        return _clearance(case, claim)
    if ctx is None:
        ctx = RuleContext()
    expert = _Experts(case, ctx) if isinstance(ctx, RuleContext) else ctx

    if claim.kind in ("blood_origin", "drip_direction"):
        expected_kind = "impact" if claim.kind == "blood_origin" else "drip_trail"
        if not any(p.id == claim.patternId and p.kind == expected_kind for p in case.patterns):
            return _result("unknown", "В деле нет указанного узора нужного вида.")
        records = [s for s in case.stains if s.reviewed and s.patternId == claim.patternId]
    else:
        records = [r for r in case.labResults if r.reviewed and r.sampleId == claim.sampleId]
        if claim.kind == "substance_present":
            records = [r for r in records if r.method == "gcms"]
        else:
            records = [r for r in records if r.method == "presumptive" and r.test == claim.test]
    try:
        if claim.kind == "blood_origin":
            return _origin(case, claim, expert, records)
        if claim.kind == "drip_direction":
            return _direction(case, claim, expert, records)
        return _chemistry(claim, expert, records)
    except NotImplementedError:
        return _result("unknown", "Экспертный модуль ещё не подключён.", records)
    except (ValueError, FileNotFoundError) as error:
        return _result("unknown", f"Эксперт не получил пригодный результат: {error}", records)
