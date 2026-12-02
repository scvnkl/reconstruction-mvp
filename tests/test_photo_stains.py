import csv
import json
import math

import cv2
import numpy as np
import pytest

from backend.experts.photo_stains import detect_stains
from eval.bpa_calibration import calibrate


def image_with_mark(angle, tip, short=60):
    image = np.full((300, 300, 3), 255, np.uint8)
    center = np.array([150, 150])
    direction = np.array([math.cos(math.radians(angle)), math.sin(math.radians(angle))])
    if tip:
        end = tuple(np.rint(center + tip * 103 * direction).astype(int))
        cv2.line(image, tuple(center), end, (0, 0, 135), 5)
    cv2.ellipse(image, tuple(center), (80, short // 2), angle, 0, 360, (0, 0, 135), -1)
    return image


@pytest.mark.parametrize("angle,tip", [(0, 1), (35, -1), (95, 1), (148, -1)])
def test_ellipse_axes_and_visible_tip(tmp_path, angle, tip):
    file = tmp_path / "mark.png"
    assert cv2.imwrite(str(file), image_with_mark(angle, tip))
    item, = detect_stains(file, 0.1)
    assert item.rejected is None
    assert item.width_mm == pytest.approx(6, rel=0.03)
    assert item.length_mm == pytest.approx(16, rel=0.03)
    assert abs((item.axis_deg - (angle + 90) + 90) % 180 - 90) <= 2
    expected = angle + 90 + (180 if tip == -1 else 0)
    assert abs((item.tip_deg - expected + 180) % 360 - 180) <= 2
    rotated, = detect_stains(file, 0.1, up_px=(1, 0))
    assert abs((rotated.tip_deg - expected + 90 + 180) % 360 - 180) <= 2


def test_flags_and_symmetry(tmp_path):
    image = image_with_mark(27, 0)
    cv2.circle(image, (0, 20), 8, (0, 0, 90), -1)
    cv2.circle(image, (25, 30), 2, (0, 0, 100), -1)
    file = tmp_path / "marks.png"
    assert cv2.imwrite(str(file), image)
    border, small, ellipse = detect_stains(file, 0.1)
    assert "краем" in border.rejected
    assert "1 мм" in small.rejected
    assert ellipse.rejected is None and ellipse.tip_deg is None


def test_bad_inputs(tmp_path):
    missing = tmp_path / "missing.jpg"
    for scale in [0, -1, float("nan")]:
        with pytest.raises(ValueError, match="масштаб"):
            detect_stains(missing, scale)
    with pytest.raises(ValueError, match="вектор"):
        detect_stains(missing, 1, (0, 0))
    with pytest.raises(ValueError, match="изображение"):
        detect_stains(missing, 1)


def test_calibration_three_photos_and_empty_frame(tmp_path):
    scales = {}
    for angle in (30, 45, 60):
        name = f"{angle}/mark.jpg"
        (tmp_path / str(angle)).mkdir()
        short = round(160 * math.sin(math.radians(angle)))
        assert cv2.imwrite(str(tmp_path / name), image_with_mark(12, 0, short))
        scales[name] = 0.1
    assert cv2.imwrite(str(tmp_path / "30/empty.jpg"), np.full((50, 50, 3), 255, np.uint8))
    scales["30/empty.jpg"] = 0.1
    (tmp_path / "scale.json").write_text(json.dumps(scales))
    csv_file = tmp_path / "results.csv"
    groups = calibrate(tmp_path, csv_file)
    assert set(groups) == {30, 45, 60}
    assert all(len(group) == 1 and group[0] < 2 for group in groups.values())
    with csv_file.open() as stream:
        rows = list(csv.DictReader(stream))
    assert len(rows) == 4 and sum(row["status"] == "нет кандидатов" for row in rows) == 1
