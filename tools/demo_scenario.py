"""Запросы демо-сценария (docs/pitch.md) по порядку: общий список для tools/warm_cache.py и tools/demo_check.py.

Ответ модели берётся из кэша, только если вход совпадает до байта. Вход детектива и экспертов зависит от состояния
дела: принятых уточнений и нитей, предложенных раньше. Поэтому сценарий начинается с чистого состояния и всегда
идёт в одном порядке. На показе держитесь этого порядка и для показаний берите «Учебный пример».
"""
from __future__ import annotations

import shutil
import sys
import time
import warnings
from dataclasses import dataclass
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

warnings.filterwarnings("ignore", message="Using `httpx` with `starlette.testclient`")
from fastapi.testclient import TestClient  # noqa: E402

from backend.app import create_app  # noqa: E402
from backend.config import Settings  # noqa: E402

CASE = "lab-305"


@dataclass(frozen=True)
class Step:
    label: str
    role: str | None          # роль ИИ (bpa, chem, parse, detective); None — шаг меняет только состояние дела
    method: str
    path: str                 # относительно /api/cases/<дело>
    body: dict[str, Any] | None = None


STEPS: list[Step] = [
    Step("Эксперт по крови: брызги на стене", "bpa", "POST", "/experts/bpa", {"patternId": "pat_wall_impact"}),
    Step("Эксперт по крови: дорожка капель", "bpa", "POST", "/experts/bpa", {"patternId": "pat_floor_drips"}),
    Step("Химик: кружка", "chem", "POST", "/experts/chem", {"sampleId": "smp_mug"}),
    Step("Химик: штатив", "chem", "POST", "/experts/chem", {"sampleId": "smp_stand"}),
    Step("Разбор показаний Белова", "parse", "POST", "/statements/stmt_belov/parse"),
    Step("Разбор показаний Осипова", "parse", "POST", "/statements/stmt_osipov/parse"),
    Step("Разбор показаний Сомовой", "parse", "POST", "/statements/stmt_somova/parse"),
    Step("Принять уточнения (учебный пример)", None, "PUT", "/clarifications"),
    Step("Детектив: версии и проверки", "detective", "POST", "/detective/propose"),
    Step("Принять версии (учебный пример)", None, "PUT", "/hypotheses"),
    Step("Детектив: сверка версии H1 с уликами", "detective", "POST", "/detective/review", {"hypothesisId": "H1"}),
]


@dataclass
class Row:
    step: Step
    http: int
    llm_status: str           # ok | off | unavailable | fallback | — (шаг без ИИ)
    model: str
    ms: int
    note: str = ""


def run_steps(settings: Settings, case_id: str = CASE) -> list[Row]:
    """Прогнать сценарий в процессе, без сервера и порта. Состояние пишется в settings.var_dir."""
    client = TestClient(create_app(settings))
    base = f"/api/cases/{case_id}"
    rows: list[Row] = []
    for step in STEPS:
        body = step.body
        if step.method == "PUT" and step.path == "/clarifications":
            body = client.get(f"{base}/examples/clarifications").json()
        if step.method == "PUT" and step.path == "/hypotheses":
            body = client.get(f"{base}/examples/hypotheses").json()
        started = time.perf_counter()
        r = client.request(step.method, base + step.path, json=body)
        ms = int((time.perf_counter() - started) * 1000)
        data = r.json() if r.headers.get("content-type", "").startswith("application/json") else {}
        status = data.get("llmStatus", "—") if isinstance(data, dict) else "—"
        model = ((data.get("llm") or {}).get("model", "") if isinstance(data, dict) else "") or ""
        note = data.get("note") or "" if isinstance(data, dict) else ""
        rows.append(Row(step, r.status_code, status, model, ms, note))
    return rows


def copy_cache(src_var: Path, dst_var: Path) -> int:
    """Скопировать ответы модели из одного var/ в другой. Возвращает число новых файлов."""
    src, dst = src_var / "cache" / "llm", dst_var / "cache" / "llm"
    if not src.is_dir():
        return 0
    dst.mkdir(parents=True, exist_ok=True)
    n = 0
    for f in src.glob("*.json"):
        target = dst / f.name
        if not target.exists():
            shutil.copy2(f, target)
            n += 1
    return n


def table(rows: list[Row]) -> str:
    lines = [f"{'шаг':<40} {'роль':<10} {'ИИ':<12} {'мс':>6}  модель"]
    for r in rows:
        lines.append(f"{r.step.label:<40} {r.step.role or '—':<10} {r.llm_status:<12} {r.ms:>6}  {r.model}"
                     + (f"  [HTTP {r.http}]" if r.http >= 400 else ""))
    return "\n".join(lines)
