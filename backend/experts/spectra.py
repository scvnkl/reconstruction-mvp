"""Поиск по номинальным массам. Пороги проекта описывают сходство с эталоном."""
import json
import math
from collections import defaultdict
from functools import lru_cache

from backend.config import ROOT
from contracts.models import SpectrumHit

MATCH = 0.85
POSSIBLE = 0.50


@lru_cache(maxsize=1)
def load_library():
    return json.loads((ROOT / "data/spectra/library.json").read_text(encoding="utf-8"))


def _vector(peaks):
    bins = defaultdict(float)
    for mz, intensity in peaks:
        if not math.isfinite(mz) or not math.isfinite(intensity) or mz <= 0 or intensity < 0:
            raise ValueError("нужны конечные положительные массы и неотрицательные интенсивности")
        bins[math.floor(mz + 0.5)] += intensity
    maximum = max(bins.values(), default=0)
    if maximum == 0:
        raise ValueError("у спектра нет положительных пиков")
    transformed = {mz: math.sqrt(value / maximum) for mz, value in bins.items() if value}
    norm = math.sqrt(sum(x * x for x in transformed.values()))
    return {mz: value / norm for mz, value in transformed.items()}


def search(spectrum, library, top=3) -> list[SpectrumHit]:
    if top < 0:
        raise ValueError("top должен быть неотрицательным")
    query = _vector(spectrum)
    results = []
    for record in library:
        ref = _vector(record["peaks"])
        score = min(1.0, sum(value * ref.get(mz, 0) for mz, value in query.items()))
        verdict = "match" if score >= MATCH else "possible" if score >= POSSIBLE else "not_detected"
        results.append(SpectrumHit(substanceId=record["id"], name=record["name"], score=score, verdict=verdict))
    return sorted(results, key=lambda hit: (-hit.score, hit.substanceId))[:top]
