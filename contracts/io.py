"""Загрузка дел с диска. Каталог truth/ здесь не читается никогда."""
from __future__ import annotations

import json
from pathlib import Path

from contracts.models import Case

CASE_FILE = "case.json"


def load_case(path: str | Path) -> Case:
    """Прочитать и строго проверить файл дела (v1 или v2)."""
    path = Path(path)
    if "truth" in path.parts:
        raise PermissionError("каталог truth/ приложению недоступен")
    return Case.model_validate(json.loads(path.read_text(encoding="utf-8")))
