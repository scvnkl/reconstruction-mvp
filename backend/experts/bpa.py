"""Эксперт по следам крови. Задание 02. Числа обязаны совпадать с tools/bpa_reference.py.

Система координат дела: миллиметры, X и Z — пол, Y — вверх. Поверхность — точка originMm,
нормаль normal (в комнату) и базис up/right, right = up × normal. Направление пятна
directionDeg — направление полёта капли вдоль поверхности: 0° = up, 90° = right.
"""
from __future__ import annotations

import hashlib
import json
import math

import numpy as np

from contracts import BpaResult, Case, DripResult, Stain, StainAngle, StainThread, Surface

DEFAULT_SAMPLES = 2000
DEFAULT_SEED = 0
CLOUD_POINTS = 200
MAX_CONDITION = 1e6
TOL = 1e-6

_CACHE: dict[str, BpaResult | DripResult] = {}


# ---------------------------------------------------------------------------
# Геометрия
# ---------------------------------------------------------------------------

def _unit(v) -> np.ndarray:
    v = np.asarray(v, dtype=float)
    n = np.linalg.norm(v)
    if n < TOL:
        raise ValueError("нулевой вектор")
    return v / n


def surface_frame(surface: Surface) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """(normal, up, right); базис должен быть правой ортонормированной тройкой."""
    n, up, right = _unit(surface.normal), _unit(surface.up), _unit(surface.right)
    if abs(n @ up) > TOL or abs(n @ right) > TOL or abs(up @ right) > TOL:
        raise ValueError(f"поверхность {surface.id}: базис не ортогонален")
    if np.linalg.norm(np.cross(up, n) - right) > 1e-6:
        raise ValueError(f"поверхность {surface.id}: должно быть right = up × normal")
    return n, up, right


def on_surface(point, surface: Surface) -> bool:
    n, _, _ = surface_frame(surface)
    return abs((np.asarray(point, float) - np.asarray(surface.originMm, float)) @ n) < 1e-3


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
    g = np.asarray(gamma_rad)[..., None]
    return np.cos(g) * up + np.sin(g) * right


def back_dirs(widths, lengths, gammas_deg, normals, ups, rights) -> np.ndarray:
    """Единичные направления от пятен назад к источнику (прямолинейное приближение)."""
    ratio = np.clip(np.asarray(widths, float) / np.asarray(lengths, float), 0.0, 1.0)
    alpha = np.arcsin(ratio)[..., None]
    t = _travel_dirs(np.radians(gammas_deg), ups, rights)
    return -(np.cos(alpha) * t - np.sin(alpha) * normals)


def nearest_point_to_lines(points: np.ndarray, dirs: np.ndarray) -> np.ndarray:
    """Точка с наименьшей суммой квадратов расстояний до прямых p_i + s·u_i. Формы (..., k, 3) → (..., 3)."""
    k = points.shape[-2]
    uuT = np.einsum("...ki,...kj->...ij", dirs, dirs)
    A = k * np.eye(3) - uuT
    proj = np.einsum("...ki,...k->...ki", dirs, np.einsum("...ki,...ki->...k", dirs, points))
    b = points.sum(axis=-2) - proj.sum(axis=-2)
    return np.linalg.solve(A, b[..., None])[..., 0]


def line_distances(origin: np.ndarray, points: np.ndarray, dirs: np.ndarray) -> np.ndarray:
    d = origin - points
    along = np.einsum("ki,ki->k", d, dirs)
    return np.linalg.norm(d - along[:, None] * dirs, axis=1)


def nearest_on_lines(target: np.ndarray, points: np.ndarray, dirs: np.ndarray) -> np.ndarray:
    """Для каждой прямой p_i + s·u_i — её точка, ближайшая к target."""
    along = np.einsum("ki,ki->k", target - points, dirs)
    return points + along[:, None] * dirs


# ---------------------------------------------------------------------------
# Выбор пятен и кэш
# ---------------------------------------------------------------------------

def _pattern_stains(case: Case, pattern_id: str, kind: str) -> tuple[list[Stain], dict[str, Surface]]:
    pattern = next((p for p in case.patterns if p.id == pattern_id), None)
    if pattern is None:
        raise ValueError(f"узор {pattern_id} не найден в деле")
    if pattern.kind != kind:
        raise ValueError(f"узор {pattern_id} имеет вид {pattern.kind}, а расчёт нужен для {kind}")
    used = [s for s in case.stains if s.patternId == pattern_id and s.reviewed]
    surfaces = {s.id: s for s in case.surfaces}
    missing = sorted({s.surfaceId for s in used} - surfaces.keys())
    if missing:
        raise ValueError(f"узор {pattern_id}: нет поверхностей {', '.join(missing)}")
    return used, surfaces


def _cache_key(kind: str, pattern_id: str, stains: list[Stain], surfaces: dict[str, Surface], **params) -> str:
    payload = {
        "kind": kind,
        "patternId": pattern_id,
        "stains": [s.model_dump(mode="json") for s in stains],
        "surfaces": [surfaces[sid].model_dump(mode="json") for sid in sorted({s.surfaceId for s in stains})],
        "params": params,
    }
    raw = json.dumps(payload, sort_keys=True, ensure_ascii=False).encode("utf-8")
    return hashlib.sha256(raw).hexdigest()


def clear_cache() -> None:
    _CACHE.clear()


def _cached(key: str, compute):
    if key not in _CACHE:
        _CACHE[key] = compute()
    return _CACHE[key].model_copy(deep=True)  # вызывающий может менять результат, кэш — нет


def _arrays(stains: list[Stain], surfaces: dict[str, Surface]):
    P, W, L, G, EW, EG, N, U, R = ([] for _ in range(9))
    for s in stains:
        surf = surfaces[s.surfaceId]
        n, up, right = surface_frame(surf)
        if not on_surface(s.positionMm, surf):
            raise ValueError(f"пятно {s.id} не лежит на поверхности {surf.id}")
        P.append(s.positionMm)
        W.append(s.widthMm)
        L.append(s.lengthMm)
        G.append(s.directionDeg)
        EW.append(s.measureErrorMm)
        EG.append(s.directionErrorDeg)
        N.append(n)
        U.append(up)
        R.append(right)
    arr = lambda x: np.asarray(x, dtype=float)  # noqa: E731
    return arr(P), arr(W), arr(L), arr(G), arr(EW), arr(EG), arr(N), arr(U), arr(R)


def _r(v) -> list[float]:
    return [round(float(x), 1) for x in v]


# ---------------------------------------------------------------------------
# Область происхождения
# ---------------------------------------------------------------------------

def solve_origin(case: Case, pattern_id: str, samples: int = DEFAULT_SAMPLES, seed: int = DEFAULT_SEED) -> BpaResult:
    """Область происхождения брызг узора `impact`.

    Берёт только пятна с reviewed=True. Углы α = arcsin(W/L), обратные прямые, точка наименьших
    квадратов и интервал 5–95 % методом Монте-Карло (samples, seed). Меньше трёх пятен →
    ValueError с понятным текстом; плохая обусловленность — предупреждение в warnings.
    """
    if samples < 1:
        raise ValueError("число испытаний должно быть положительным")
    used, surfaces = _pattern_stains(case, pattern_id, "impact")
    if len(used) < 3:
        raise ValueError(
            f"узор {pattern_id}: для области происхождения нужно не меньше трёх проверенных пятен, "
            f"проверено {len(used)}")
    key = _cache_key("impact", pattern_id, used, surfaces, samples=samples, seed=seed)
    return _cached(key, lambda: _solve(pattern_id, used, surfaces, samples, seed))


def _solve(pattern_id: str, used: list[Stain], surfaces: dict[str, Surface], samples: int, seed: int) -> BpaResult:
    P, W, L, G, EW, EG, N, U, R = _arrays(used, surfaces)
    k = len(used)

    u0 = back_dirs(W, L, G, N, U, R)
    best = nearest_point_to_lines(P, u0)
    cond = float(np.linalg.cond(k * np.eye(3) - u0.T @ u0))

    # Порядок вызовов генератора совпадает с эталоном: иначе разойдутся числа.
    rng = np.random.default_rng(seed)
    Ws = np.maximum(W + rng.uniform(-1, 1, (samples, k)) * EW, 1e-6)
    Ls = np.maximum(L + rng.uniform(-1, 1, (samples, k)) * EW, 1e-6)
    Gs = G + rng.uniform(-1, 1, (samples, k)) * EG
    us = back_dirs(Ws, Ls, Gs, N[None], U[None], R[None])
    cloud = nearest_point_to_lines(np.broadcast_to(P, (samples, k, 3)), us)

    p5, med, p95 = (np.percentile(cloud, q, axis=0) for q in (5, 50, 95))
    dist = line_distances(best, P, u0)
    ahead = np.einsum("ki,ki->k", best - P, u0)

    warnings = []
    if cond > MAX_CONDITION:
        warnings.append("направления почти параллельны: область плохо определена")
    if np.any(ahead <= 0):
        warnings.append("источник оказался за поверхностью для части пятен")
    warnings.append("прямолинейное приближение без учёта гравитации: высота источника обычно завышается")

    angles = []
    for i, s in enumerate(used):
        lo, hi = impact_angle_range_deg(s.widthMm, s.lengthMm, s.measureErrorMm)
        angles.append(StainAngle(
            stainId=s.id,
            alphaDeg=round(impact_angle_deg(s.widthMm, s.lengthMm), 1),
            alphaRangeDeg=[round(lo, 1), round(hi, 1)],
            lineDistanceMm=round(float(dist[i]), 1),
        ))

    ends = nearest_on_lines(med, P, u0)
    threads = [StainThread(stainId=s.id, startMm=_r(P[i]), endMm=_r(ends[i])) for i, s in enumerate(used)]
    step = max(1, samples // CLOUD_POINTS)
    cloud_pts = [_r(p) for p in cloud[::step][:CLOUD_POINTS]]

    return BpaResult(
        patternId=pattern_id,
        method="least_squares_lines+monte_carlo",
        samples=samples,
        seed=seed,
        stainIds=[s.id for s in used],
        bestMm=_r(best),
        medianMm=_r(med),
        p5Mm=_r(p5),
        p95Mm=_r(p95),
        heightRangeMm=[round(float(p5[1]), 1), round(float(p95[1]), 1)],
        conditionNumber=round(cond, 2),
        rmsLineDistanceMm=round(float(np.sqrt(np.mean(dist ** 2))), 1),
        angles=angles,
        warnings=warnings,
        threads=threads,
        cloudMm=cloud_pts,
    )


# ---------------------------------------------------------------------------
# Дорожка капель
# ---------------------------------------------------------------------------

def drip_direction(case: Case, pattern_id: str) -> DripResult:
    """Среднее направление хвостов капель узора `drip_trail` в плоскости XZ и длина результирующей R."""
    used, surfaces = _pattern_stains(case, pattern_id, "drip_trail")
    if not used:
        raise ValueError(f"узор {pattern_id}: нет проверенных капель")
    key = _cache_key("drip_trail", pattern_id, used, surfaces)
    return _cached(key, lambda: _drips(pattern_id, used, surfaces))


def _drips(pattern_id: str, used: list[Stain], surfaces: dict[str, Surface]) -> DripResult:
    vecs = []
    for s in used:
        _, up, right = surface_frame(surfaces[s.surfaceId])
        t = _travel_dirs(math.radians(s.directionDeg), up, right)
        flat = np.array([t[0], 0.0, t[2]])
        if np.linalg.norm(flat) < TOL:
            raise ValueError(f"капля {s.id}: направление вертикально, проекции на пол нет")
        vecs.append(_unit(flat))
    mean = np.array(vecs).mean(axis=0)
    resultant = float(np.linalg.norm(mean))
    direction = mean / resultant if resultant > TOL else np.zeros(3)
    return DripResult(
        patternId=pattern_id,
        stainIds=[s.id for s in used],
        directionXZ=[round(float(direction[0]), 4), round(float(direction[2]), 4)],
        angleDegFromX=round(math.degrees(math.atan2(direction[2], direction[0])), 1),
        resultantLength=min(1.0, round(resultant, 3)),
    )


def angle_between_xz(a_xz, b_xz) -> float:
    a = _unit([a_xz[0], 0, a_xz[1]])
    b = _unit([b_xz[0], 0, b_xz[1]])
    return math.degrees(math.acos(max(-1.0, min(1.0, float(a @ b)))))
