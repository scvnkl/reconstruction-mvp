"""Журнал запусков ИИ: var/<caseId>/runs.jsonl, одна строка на каждый вызов модели."""
from __future__ import annotations

import hashlib
import json
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any


def input_hash(system: str, user: str) -> str:
    return hashlib.sha256((system + "\x00" + user).encode("utf-8")).hexdigest()[:16]


def runs_path(var_dir: Path, case_id: str) -> Path:
    return Path(var_dir) / case_id / "runs.jsonl"


def log_run(var_dir: Path, case_id: str, record: dict[str, Any]) -> None:
    """Дописать запись. Поля: agent, model, promptVersion, inputHash, cached, response, attempt, guard, outcome, durationMs."""
    path = runs_path(var_dir, case_id)
    path.parent.mkdir(parents=True, exist_ok=True)
    record = {"time": datetime.now(timezone.utc).isoformat(timespec="seconds"), **record}
    with path.open("a", encoding="utf-8") as f:
        f.write(json.dumps(record, ensure_ascii=False) + "\n")


def read_runs(var_dir: Path, case_id: str) -> list[dict[str, Any]]:
    path = runs_path(var_dir, case_id)
    if not path.is_file():
        return []
    runs = []
    for line in path.read_text(encoding="utf-8").splitlines():
        try:
            runs.append(json.loads(line))
        except ValueError:
            continue  # оборванная строка не должна ломать отчёт
    return runs


def guard_summary(runs: list[dict[str, Any]]) -> dict[str, Any]:
    """Сводка для метрики M5. Запрос = вся цепочка попыток одного вызова агента (по последней записи, final=True).

    rejectedBeforeRetry — первая попытка отклонена стражем; rejectedAfterRetry — отклонена и после повтора
    (ответ пришлось урезать или заменить результатом алгоритма).
    """
    finals = [r for r in runs if r.get("final")]
    first_rejected = sum(1 for r in finals if r.get("firstAttemptRejected"))
    after = sum(1 for r in finals if r.get("outcome") in ("salvaged", "fallback"))
    return {
        "requests": len(finals), "modelCalls": len(runs),
        "rejectedBeforeRetry": first_rejected, "rejectedAfterRetry": after,
        "fromCache": sum(1 for r in runs if r.get("cached")),
        "byOutcome": {o: sum(1 for r in finals if r.get("outcome") == o) for o in ("accepted", "salvaged", "fallback")},
    }


if __name__ == "__main__":
    from backend.config import Settings

    if len(sys.argv) != 2:
        sys.exit("python -m backend.agents.audit <caseId>")
    print(json.dumps(guard_summary(read_runs(Settings.from_env().var_dir, sys.argv[1])), ensure_ascii=False, indent=2))
