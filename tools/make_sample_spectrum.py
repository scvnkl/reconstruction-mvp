"""Создать численный учебный образец из двух библиотечных сигналов."""
import json
import random
from collections import defaultdict

from backend.config import ROOT
from backend.experts.spectra import load_library


def make_sample(seed=5):
    refs = {entry["id"]: entry for entry in load_library()}
    rng = random.Random(seed)
    signal = defaultdict(float)
    for name, weight in [("diphenhydramine", 1.0), ("caffeine", 0.35)]:
        peaks = refs[name]["peaks"]
        total = sum(value for _, value in peaks)
        for mz, value in peaks:
            signal[mz] += weight * value / total
    for mz in sorted(signal):
        signal[mz] *= rng.uniform(0.94, 1.06)
    available = [mz for mz in range(40, 290) if mz not in signal]
    for mz in rng.sample(available, 3):
        signal[mz] = rng.uniform(0.0005, 0.002)
    return {
        "sampleId": "smp_mug", "synthetic": True, "seed": seed,
        "description": "Смоделированная сумма спектров, веса заданы для численных сигналов.",
        "references": [refs[k]["source"] for k in ("diphenhydramine", "caffeine")],
        "license": "CC BY-NC-SA",
        "peaks": [[mz, round(value, 9)] for mz, value in sorted(signal.items())],
    }


if __name__ == "__main__":
    path = ROOT / "cases/lab-305/spectra/smp_mug.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(make_sample(), ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(path)
