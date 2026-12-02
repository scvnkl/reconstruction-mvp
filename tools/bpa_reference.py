#!/usr/bin/env python3
"""Эталонная реализация расчётов эксперта по следам крови (BPA).

Зачем этот файл:
  * генерирует учебные пятна по известной точке происхождения (истина для тестов);
  * решает обратную задачу: пятна -> область происхождения с неопределённостью;
  * печатает карточки пятен в масштабе 1:1 для постановки сцены;
  * проверяет честность неопределённости (coverage).

Модуль backend/experts/bpa.py (задание 02) должен давать те же числа, что и этот файл.
Зависимость одна: numpy.

Система координат дела: миллиметры, начало — нижний угол комнаты, X и Z — пол, Y — вверх.
Поверхность задаётся точкой originMm, нормалью normal (смотрит в комнату) и базисом
up/right в плоскости поверхности. Обязательно right = up × normal.
Направление пятна directionDeg — направление полёта капли вдоль поверхности
(в сторону «хвоста»): 0° = up, 90° = right.

Примеры:
  python tools/bpa_reference.py solve cases/lab-305/case.json --pattern pat_wall_impact
  python tools/bpa_reference.py drips cases/lab-305/case.json --pattern pat_floor_drips
  python tools/bpa_reference.py generate cases/lab-305/truth/bpa_spec.json
  python tools/bpa_reference.py coverage cases/lab-305/truth/bpa_spec.json --trials 200
  python tools/bpa_reference.py cards cases/lab-305/case.json --pattern pat_wall_impact --out stains.svg
"""
from __future__ import annotations

import argparse
import json
import math
import sys
from pathlib import Path

import numpy as np

DEFAULT_SAMPLES = 2000
DEFAULT_SEED = 0
TOL = 1e-6


# ---------------------------------------------------------------------------
# Геометрия поверхностей
# ---------------------------------------------------------------------------

def _unit(v) -> np.ndarray:
    v = np.asarray(v, dtype=float)
    n = np.linalg.norm(v)
    if n < TOL:
        raise ValueError("нулевой вектор")
    return v / n


def surface_frame(surface: dict) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Возвращает (normal, up, right) и проверяет, что это правая ортонормированная тройка."""
    n, up, right = _unit(surface["normal"]), _unit(surface["up"]), _unit(surface["right"])
    if abs(n @ up) > TOL or abs(n @ right) > TOL or abs(up @ right) > TOL:
        raise ValueError(f"поверхность {surface.get('id')}: базис не ортогонален")
    if np.linalg.norm(np.cross(up, n) - right) > 1e-6:
        raise ValueError(f"поверхность {surface.get('id')}: должно быть right = up × normal")
    return n, up, right


def on_surface(point, surface: dict) -> bool:
    n, _, _ = surface_frame(surface)
    return abs((np.asarray(point, float) - np.asarray(surface["originMm"], float)) @ n) < 1e-3


# ---------------------------------------------------------------------------
# Одно пятно
# ---------------------------------------------------------------------------

def impact_angle_deg(width: float, length: float) -> float:
    """Угол соударения α = arcsin(W / L). При W >= L пятно круглое, α = 90°."""
    if width <= 0 or length <= 0:
        raise ValueError("ширина и длина пятна должны быть положительными")
    return math.degrees(math.asin(min(1.0, width / length)))


def impact_angle_range_deg(width: float, length: float, err: float) -> tuple[float, float]:
    """Диапазон α при погрешности ±err мм каждой оси (худшие сочетания)."""
    lo = impact_angle_deg(max(width - err, 1e-9), length + err)
    hi_ratio = (width + err) / max(length - err, 1e-9)
    hi = 90.0 if hi_ratio >= 1 else math.degrees(math.asin(hi_ratio))
    return lo, hi


def _travel_dirs(gamma_rad, up, right):
    """Направление полёта вдоль поверхности для массива углов (shape (..., 3))."""
    g = np.asarray(gamma_rad)[..., None]
    return np.cos(g) * up + np.sin(g) * right


def back_dirs(widths, lengths, gammas_deg, normals, ups, rights) -> np.ndarray:
    """Единичные направления от пятен назад к источнику (прямолинейное приближение).

    Все аргументы — массивы одинаковой формы (..., k) для скаляров и (..., k, 3) для векторов.
    """
    ratio = np.clip(np.asarray(widths, float) / np.asarray(lengths, float), 0.0, 1.0)
    alpha = np.arcsin(ratio)[..., None]
    t = _travel_dirs(np.radians(gammas_deg), ups, rights)
    v = np.cos(alpha) * t - np.sin(alpha) * normals  # скорость капли при ударе
    return -v


# ---------------------------------------------------------------------------
# Точка, ближайшая к набору прямых (метод наименьших квадратов)
# ---------------------------------------------------------------------------

def nearest_point_to_lines(points: np.ndarray, dirs: np.ndarray) -> np.ndarray:
    """points, dirs: (..., k, 3). Возвращает (..., 3).

    Минимизирует сумму квадратов расстояний до прямых p_i + s*u_i:
    Σ(I − u uᵀ) x = Σ(I − u uᵀ) p.
    """
    k = points.shape[-2]
    eye = np.eye(3)
    uuT = np.einsum("...ki,...kj->...ij", dirs, dirs)
    A = k * eye - uuT
    proj = np.einsum("...ki,...k->...ki", dirs, np.einsum("...ki,...ki->...k", dirs, points))
    b = points.sum(axis=-2) - proj.sum(axis=-2)
    return np.linalg.solve(A, b[..., None])[..., 0]


def line_distances(origin: np.ndarray, points: np.ndarray, dirs: np.ndarray) -> np.ndarray:
    d = origin - points
    along = np.einsum("ki,ki->k", d, dirs)
    perp = d - along[:, None] * dirs
    return np.linalg.norm(perp, axis=1)


# ---------------------------------------------------------------------------
# Обратная задача для узора брызг
# ---------------------------------------------------------------------------

def _pattern_arrays(stains: list[dict], surfaces: dict[str, dict]):
    P, W, L, G, EW, EG, N, U, R = [], [], [], [], [], [], [], [], []
    for s in stains:
        surf = surfaces[s["surfaceId"]]
        n, up, right = surface_frame(surf)
        if not on_surface(s["positionMm"], surf):
            raise ValueError(f"пятно {s['id']} не лежит на поверхности {surf['id']}")
        P.append(s["positionMm"])
        W.append(s["widthMm"])
        L.append(s["lengthMm"])
        G.append(s["directionDeg"])
        EW.append(s.get("measureErrorMm", 0.0))
        EG.append(s.get("directionErrorDeg", 0.0))
        N.append(n)
        U.append(up)
        R.append(right)
    arr = lambda x: np.asarray(x, dtype=float)  # noqa: E731
    return arr(P), arr(W), arr(L), arr(G), arr(EW), arr(EG), arr(N), arr(U), arr(R)


def solve_origin(stains: list[dict], surfaces: dict[str, dict],
                 samples: int = DEFAULT_SAMPLES, seed: int = DEFAULT_SEED) -> dict:
    """Область происхождения узора брызг.

    Погрешности пятна (±measureErrorMm для ширины и длины, ±directionErrorDeg для направления)
    трактуются как равномерные границы. Неопределённость — метод Монте-Карло.
    Возвращает медиану и 5–95 % по каждой оси, углы соударения, невязки и предупреждения.
    """
    used = [s for s in stains if s.get("reviewed", True)]
    if len(used) < 3:
        raise ValueError("для области происхождения нужно не меньше трёх проверенных пятен")
    P, W, L, G, EW, EG, N, U, R = _pattern_arrays(used, surfaces)

    u0 = back_dirs(W, L, G, N, U, R)
    best = nearest_point_to_lines(P, u0)
    cond = float(np.linalg.cond(len(used) * np.eye(3) - u0.T @ u0))

    rng = np.random.default_rng(seed)
    k = len(used)
    Ws = W + rng.uniform(-1, 1, (samples, k)) * EW
    Ls = L + rng.uniform(-1, 1, (samples, k)) * EW
    Gs = G + rng.uniform(-1, 1, (samples, k)) * EG
    Ws = np.maximum(Ws, 1e-6)
    Ls = np.maximum(Ls, 1e-6)
    us = back_dirs(Ws, Ls, Gs, N[None], U[None], R[None])
    cloud = nearest_point_to_lines(np.broadcast_to(P, (samples, k, 3)), us)

    p5, med, p95 = (np.percentile(cloud, q, axis=0) for q in (5, 50, 95))
    dist = line_distances(best, P, u0)
    ahead = np.einsum("ki,ki->k", best - P, u0)

    warnings = []
    if cond > 1e6:
        warnings.append("направления почти параллельны: область плохо определена")
    if np.any(ahead <= 0):
        warnings.append("источник оказался за поверхностью для части пятен")
    warnings.append("прямолинейное приближение без учёта гравитации: высота источника обычно завышается")

    angles = []
    for s in used:
        lo, hi = impact_angle_range_deg(s["widthMm"], s["lengthMm"], s.get("measureErrorMm", 0.0))
        angles.append({"stainId": s["id"],
                       "alphaDeg": round(impact_angle_deg(s["widthMm"], s["lengthMm"]), 1),
                       "alphaRangeDeg": [round(lo, 1), round(hi, 1)],
                       "lineDistanceMm": round(float(dist[used.index(s)]), 1)})

    def r(v):
        return [round(float(x), 1) for x in v]

    return {
        "method": "least_squares_lines+monte_carlo",
        "samples": samples,
        "seed": seed,
        "stainIds": [s["id"] for s in used],
        "bestMm": r(best),
        "medianMm": r(med),
        "p5Mm": r(p5),
        "p95Mm": r(p95),
        "heightRangeMm": [round(float(p5[1]), 1), round(float(p95[1]), 1)],
        "conditionNumber": round(cond, 2),
        "rmsLineDistanceMm": round(float(np.sqrt(np.mean(dist ** 2))), 1),
        "angles": angles,
        "warnings": warnings,
    }


# ---------------------------------------------------------------------------
# Направление дорожки капель
# ---------------------------------------------------------------------------

def drip_direction(stains: list[dict], surfaces: dict[str, dict]) -> dict:
    """Среднее направление движения источника по вытянутым каплям на горизонтальной поверхности.

    Возвращает направление в плоскости пола (X, Z), угол в градусах от +X к +Z
    и длину результирующего вектора R (1 — все капли согласованы, 0 — разброс).
    """
    used = [s for s in stains if s.get("reviewed", True)]
    if not used:
        raise ValueError("нет проверенных капель")
    vecs = []
    for s in used:
        n, up, right = surface_frame(surfaces[s["surfaceId"]])
        t = _travel_dirs(math.radians(s["directionDeg"]), up, right)
        flat = np.array([t[0], 0.0, t[2]])
        vecs.append(_unit(flat))
    vecs = np.array(vecs)
    mean = vecs.mean(axis=0)
    resultant = float(np.linalg.norm(mean))
    direction = mean / resultant if resultant > TOL else np.zeros(3)
    return {
        "stainIds": [s["id"] for s in used],
        "directionXZ": [round(float(direction[0]), 4), round(float(direction[2]), 4)],
        "angleDegFromX": round(math.degrees(math.atan2(direction[2], direction[0])), 1),
        "resultantLength": round(resultant, 3),
    }


def angle_between_xz(a_xz, b_xz) -> float:
    a = _unit([a_xz[0], 0, a_xz[1]])
    b = _unit([b_xz[0], 0, b_xz[1]])
    return math.degrees(math.acos(max(-1.0, min(1.0, float(a @ b)))))


# ---------------------------------------------------------------------------
# Генерация учебных пятен по истинной точке происхождения
# ---------------------------------------------------------------------------

def generate_impact_stain(stain_id: str, origin, position, surface: dict, width: float) -> dict:
    n, up, right = surface_frame(surface)
    P, O = np.asarray(position, float), np.asarray(origin, float)
    if not on_surface(P, surface):
        raise ValueError(f"{stain_id}: точка не лежит на поверхности {surface['id']}")
    v = _unit(P - O)
    sin_a = -(v @ n)
    if sin_a <= 0:
        raise ValueError(f"{stain_id}: источник находится за поверхностью")
    tangent = v - (v @ n) * n
    gamma = 0.0 if np.linalg.norm(tangent) < TOL else math.degrees(
        math.atan2(_unit(tangent) @ right, _unit(tangent) @ up)) % 360
    return {"id": stain_id, "surfaceId": surface["id"], "positionMm": [float(x) for x in P],
            "widthMm": width, "lengthMm": width / sin_a, "directionDeg": gamma}


def generate_drip_stain(stain_id: str, position, surface: dict, width: float,
                        motion_xz, alpha_deg: float) -> dict:
    n, up, right = surface_frame(surface)
    m = np.array([motion_xz[0], 0.0, motion_xz[1]], float)
    t = _unit(m - (m @ n) * n)
    gamma = math.degrees(math.atan2(t @ right, t @ up)) % 360
    return {"id": stain_id, "surfaceId": surface["id"], "positionMm": [float(x) for x in position],
            "widthMm": width, "lengthMm": width / math.sin(math.radians(alpha_deg)),
            "directionDeg": gamma}


def apply_noise(stain: dict, rng: np.random.Generator, err_mm: float, err_deg: float) -> dict:
    s = dict(stain)
    s["widthMm"] = round(max(0.5, s["widthMm"] + rng.uniform(-err_mm, err_mm) * 0.5), 1)
    s["lengthMm"] = round(max(s["widthMm"], s["lengthMm"] + rng.uniform(-err_mm, err_mm) * 0.5), 1)
    s["directionDeg"] = round((s["directionDeg"] + rng.uniform(-err_deg, err_deg) * 0.5) % 360, 1)
    return s


def generate_from_spec(spec: dict) -> list[dict]:
    """Строит пятна по файлу-спецификации (см. cases/lab-305/truth/bpa_spec.json)."""
    surfaces = {s["id"]: s for s in spec["surfaces"]}
    rng = np.random.default_rng(spec.get("noiseSeed", 0))
    out = []
    for pat in spec["patterns"]:
        err_mm = pat.get("measureErrorMm", 0.2)
        err_deg = pat.get("directionErrorDeg", 3.0)
        for st in pat["stains"]:
            surf = surfaces[pat["surfaceId"]]
            if pat["kind"] == "impact":
                s = generate_impact_stain(st["id"], pat["trueOriginMm"], st["positionMm"], surf, st["widthMm"])
            else:
                s = generate_drip_stain(st["id"], st["positionMm"], surf, st["widthMm"],
                                        pat["trueMotionXZ"], st["alphaDeg"])
            if pat.get("noise", True):
                s = apply_noise(s, rng, err_mm, err_deg)
            else:
                s["lengthMm"] = round(s["lengthMm"], 3)
                s["directionDeg"] = round(s["directionDeg"], 3)
            s.update({"patternId": pat["id"], "measureErrorMm": err_mm, "directionErrorDeg": err_deg,
                      "sourceId": pat["sourceId"], "reviewed": True})
            s["positionMm"] = [round(x, 1) for x in s["positionMm"]]
            out.append(s)
    return out


def coverage(spec: dict, pattern_id: str, trials: int, samples: int, seed: int) -> dict:
    """Насколько честна неопределённость: доля испытаний, где истина попала в 5–95 %."""
    pat = next(p for p in spec["patterns"] if p["id"] == pattern_id)
    surfaces = {s["id"]: s for s in spec["surfaces"]}
    surf = surfaces[pat["surfaceId"]]
    truth = np.asarray(pat["trueOriginMm"], float)
    clean = [generate_impact_stain(s["id"], truth, s["positionMm"], surf, s["widthMm"]) for s in pat["stains"]]
    err_mm = pat.get("measureErrorMm", 0.2)
    err_deg = pat.get("directionErrorDeg", 3.0)
    rng = np.random.default_rng(seed)
    hit_y = hit_all = 0
    errors = []
    for i in range(trials):
        noisy = []
        for s in clean:
            n = dict(s)
            n["widthMm"] = max(0.3, s["widthMm"] + rng.uniform(-err_mm, err_mm))
            n["lengthMm"] = max(n["widthMm"], s["lengthMm"] + rng.uniform(-err_mm, err_mm))
            n["directionDeg"] = s["directionDeg"] + rng.uniform(-err_deg, err_deg)
            n.update({"measureErrorMm": err_mm, "directionErrorDeg": err_deg})
            noisy.append(n)
        res = solve_origin(noisy, surfaces, samples=samples, seed=seed + 1 + i)
        lo, hi, med = np.array(res["p5Mm"]), np.array(res["p95Mm"]), np.array(res["medianMm"])
        inside = (lo <= truth) & (truth <= hi)
        hit_y += bool(inside[1])
        hit_all += bool(inside.all())
        errors.append(np.linalg.norm(med - truth))
    return {"patternId": pattern_id, "trials": trials,
            "heightCoverage": round(hit_y / trials, 3),
            "boxCoverage": round(hit_all / trials, 3),
            "medianErrorMm": round(float(np.median(errors)), 1),
            "p90ErrorMm": round(float(np.percentile(errors, 90)), 1),
            "note": "номинал по каждой оси — 0.90; по трём осям сразу ожидаемо ниже"}


# ---------------------------------------------------------------------------
# Печать карточек пятен 1:1 (SVG в миллиметрах)
# ---------------------------------------------------------------------------

def stain_cards_svg(stains: list[dict], title: str) -> str:
    card, cols, margin = 60.0, 3, 10.0
    rows = math.ceil(len(stains) / cols)
    width_mm = margin * 2 + cols * card
    height_mm = margin * 2 + rows * card + 10
    parts = [f'<svg xmlns="http://www.w3.org/2000/svg" width="{width_mm}mm" height="{height_mm}mm" '
             f'viewBox="0 0 {width_mm} {height_mm}">',
             f'<text x="{margin}" y="{margin - 2}" font-size="4" font-family="sans-serif">{title}. '
             f'Масштаб 1:1. Стрелка ↑ — направление up поверхности.</text>']
    for i, s in enumerate(stains):
        cx = margin + (i % cols) * card + card / 2
        cy = margin + 6 + (i // cols) * card + card / 2
        g = math.radians(s["directionDeg"])
        dx, dy = math.sin(g), -math.cos(g)
        theta = math.degrees(math.atan2(dy, dx))
        a, b = s["lengthMm"] / 2, s["widthMm"] / 2
        tail0 = (cx + dx * a, cy + dy * a)
        tail1 = (cx + dx * (a + 0.6 * s["lengthMm"]), cy + dy * (a + 0.6 * s["lengthMm"]))
        x0, y0 = cx - card / 2, cy - card / 2
        parts += [
            f'<rect x="{x0 + 1}" y="{y0 + 1}" width="{card - 2}" height="{card - 2}" fill="none" '
            f'stroke="#999" stroke-width="0.2" stroke-dasharray="1 1"/>',
            f'<line x1="{cx - 6}" y1="{cy}" x2="{cx + 6}" y2="{cy}" stroke="#bbb" stroke-width="0.15"/>',
            f'<line x1="{cx}" y1="{cy - 6}" x2="{cx}" y2="{cy + 6}" stroke="#bbb" stroke-width="0.15"/>',
            f'<ellipse cx="{cx}" cy="{cy}" rx="{a}" ry="{b}" fill="#7a0010" '
            f'transform="rotate({theta:.2f} {cx} {cy})"/>',
            f'<line x1="{tail0[0]:.2f}" y1="{tail0[1]:.2f}" x2="{tail1[0]:.2f}" y2="{tail1[1]:.2f}" '
            f'stroke="#7a0010" stroke-width="{min(0.8, b):.2f}" stroke-linecap="round"/>',
            f'<text x="{x0 + 3}" y="{y0 + 6}" font-size="3.5" font-family="sans-serif">{s["id"]}</text>',
            f'<text x="{x0 + 3}" y="{y0 + card - 4}" font-size="2.6" font-family="sans-serif">'
            f'({s["positionMm"][0]:.0f}, {s["positionMm"][1]:.0f}, {s["positionMm"][2]:.0f}) мм</text>',
            f'<text x="{x0 + card - 8}" y="{y0 + 7}" font-size="5" font-family="sans-serif">↑</text>',
        ]
    parts.append("</svg>")
    return "\n".join(parts)


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------

def _load(path: str) -> dict:
    return json.loads(Path(path).read_text(encoding="utf-8"))


def _case_pattern(case: dict, pattern_id: str):
    surfaces = {s["id"]: s for s in case["surfaces"]}
    stains = [s for s in case["stains"] if s["patternId"] == pattern_id]
    if not stains:
        raise SystemExit(f"в деле нет пятен узора {pattern_id}")
    return stains, surfaces


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("solve", help="область происхождения узора брызг из дела")
    p.add_argument("case"), p.add_argument("--pattern", required=True)
    p.add_argument("--samples", type=int, default=DEFAULT_SAMPLES), p.add_argument("--seed", type=int, default=DEFAULT_SEED)
    p = sub.add_parser("drips", help="направление дорожки капель из дела")
    p.add_argument("case"), p.add_argument("--pattern", required=True)
    p = sub.add_parser("generate", help="пятна по спецификации с истинной точкой")
    p.add_argument("spec")
    p = sub.add_parser("coverage", help="проверка честности неопределённости")
    p.add_argument("spec"), p.add_argument("--pattern", default=None)
    p.add_argument("--trials", type=int, default=200), p.add_argument("--samples", type=int, default=500)
    p.add_argument("--seed", type=int, default=1)
    p = sub.add_parser("cards", help="SVG-карточки пятен 1:1 для печати")
    p.add_argument("case"), p.add_argument("--pattern", required=True), p.add_argument("--out", required=True)
    a = ap.parse_args(argv)

    if a.cmd == "solve":
        stains, surfaces = _case_pattern(_load(a.case), a.pattern)
        print(json.dumps(solve_origin(stains, surfaces, a.samples, a.seed), ensure_ascii=False, indent=2))
    elif a.cmd == "drips":
        stains, surfaces = _case_pattern(_load(a.case), a.pattern)
        print(json.dumps(drip_direction(stains, surfaces), ensure_ascii=False, indent=2))
    elif a.cmd == "generate":
        print(json.dumps(generate_from_spec(_load(a.spec)), ensure_ascii=False, indent=2))
    elif a.cmd == "coverage":
        spec = _load(a.spec)
        pid = a.pattern or next(p["id"] for p in spec["patterns"] if p["kind"] == "impact")
        print(json.dumps(coverage(spec, pid, a.trials, a.samples, a.seed), ensure_ascii=False, indent=2))
    elif a.cmd == "cards":
        case = _load(a.case)
        stains, _ = _case_pattern(case, a.pattern)
        Path(a.out).write_text(stain_cards_svg(stains, f"{case['title']} — {a.pattern}"), encoding="utf-8")
        print(f"сохранено: {a.out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
