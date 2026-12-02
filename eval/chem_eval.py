"""M3: устойчивость top-1 к искусственным искажениям библиотечных сигналов."""
import random
from collections import Counter

from backend.experts.spectra import load_library, search


def evaluate(library, trials=50, seed=5):
    rng = random.Random(seed)
    confusion = Counter()
    for ref in library:
        maximum = max(value for _, value in ref["peaks"])
        for _ in range(trials):
            gain = rng.uniform(0.4, 1.6)
            peaks = [[mz, value * gain * rng.uniform(0.65, 1.35)] for mz, value in ref["peaks"]]
            for mz in rng.sample(range(30, 321), 5):
                peaks.append([mz, maximum * gain * rng.uniform(0.02, 0.20)])
            best, = search(peaks, library, top=1)
            confusion[ref["id"], best.substanceId] += 1
    return confusion


if __name__ == "__main__":
    library = load_library()
    counts = evaluate(library)
    print("Вещество | верных top-1 / 50")
    correct = 0
    for item in library:
        key = item["id"]
        correct += counts[key, key]
        print(f"{item['name']} | {counts[key, key]} / 50")
    print(f"Всего: {correct} / {counts.total()} ({correct / counts.total():.1%})")
    for a, b in [("diphenhydramine", "doxylamine"), ("doxylamine", "diphenhydramine")]:
        print(f"{a} → {b}: {counts[a, b]} / 50")
