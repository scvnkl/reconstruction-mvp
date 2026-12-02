"""Проверка оптического измерения на фотографиях учебных цветных капель."""
from __future__ import annotations

import argparse
import csv
import json
import math
from pathlib import Path
from statistics import mean

from backend.experts.photo_stains import detect_stains


def calibrate(root: Path, output: Path):
    scales = json.loads((root / "scale.json").read_text(encoding="utf-8"))
    photos = sorted(p for p in root.glob("*/*") if p.suffix.lower() in {".jpg", ".jpeg", ".png"})
    if not photos:
        raise ValueError("не найдены фото в папках с эталонными углами")
    errors = {}
    rows = []
    for photo in photos:
        reference = float(photo.parent.name)
        if not 0 < reference <= 90:
            raise ValueError(f"угол вне диапазона (0, 90]: {photo.parent.name}")
        name = photo.relative_to(root).as_posix()
        if name not in scales:
            raise ValueError(f"в scale.json отсутствует масштаб для {name}")
        group = errors.setdefault(reference, [])
        candidates = detect_stains(photo, scales[name])
        for number, candidate in enumerate(candidates, 1):
            if candidate.rejected:
                rows.append([name, number, reference, "", "", candidate.rejected])
                continue
            measured = math.degrees(math.asin(min(1.0, candidate.width_mm / candidate.length_mm)))
            error = abs(measured - reference)
            group.append(error)
            rows.append([name, number, reference, measured, error, "измерено"])
        if not candidates:
            rows.append([name, "", reference, "", "", "нет кандидатов"])
    with output.open("w", newline="", encoding="utf-8") as stream:
        writer = csv.writer(stream)
        writer.writerow(["photo", "candidate", "reference_deg", "measured_deg", "abs_error_deg", "status"])
        writer.writerows(rows)
    return errors


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    parser.add_argument("csv", type=Path)
    args = parser.parse_args()
    errors = calibrate(args.folder, args.csv)
    for angle, group in sorted(errors.items()):
        mae = f"{mean(group):.2f}°" if group else "нет измерений"
        print(f"{angle:g}°: n={len(group)}, MAE={mae}")
    all_errors = [value for group in errors.values() for value in group]
    if all_errors:
        print(f"Всего: n={len(all_errors)}, MAE={mean(all_errors):.2f}°")
    return 0 if all_errors else 1


if __name__ == "__main__":
    raise SystemExit(main())
