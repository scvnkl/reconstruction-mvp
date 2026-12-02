"""Кэш ответов модели по хэшу входа. Файлы — var/cache/llm/<sha256>.json."""
from __future__ import annotations

import hashlib
import json
import os
import tempfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any


def cache_key(model: str, prompt_version: str, system: str, user: str, schema: dict[str, Any]) -> str:
    """sha256 от модели, версии промпта, системного и пользовательского текста и схемы."""
    blob = json.dumps(
        {"model": model, "promptVersion": prompt_version, "system": system, "user": user, "schema": schema},
        ensure_ascii=False, sort_keys=True, separators=(",", ":"),
    )
    return hashlib.sha256(blob.encode("utf-8")).hexdigest()


class LlmCache:
    def __init__(self, directory: Path):
        self.dir = Path(directory)

    def path(self, key: str) -> Path:
        return self.dir / f"{key}.json"

    def get(self, key: str) -> dict[str, Any] | None:
        """Запись кэша или None. Повреждённый файл считается промахом."""
        try:
            record = json.loads(self.path(key).read_text(encoding="utf-8"))
            return record if isinstance(record, dict) and "response" in record else None
        except (OSError, ValueError):
            return None

    def put(self, key: str, record: dict[str, Any]) -> None:
        """Атомарная запись: временный файл и переименование."""
        self.dir.mkdir(parents=True, exist_ok=True)
        record = {**record, "key": key, "createdAt": datetime.now(timezone.utc).isoformat(timespec="seconds")}
        fd, tmp = tempfile.mkstemp(dir=self.dir, suffix=".tmp")
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as f:
                json.dump(record, f, ensure_ascii=False, indent=1)
            os.replace(tmp, self.path(key))
        except BaseException:
            Path(tmp).unlink(missing_ok=True)
            raise

    def __len__(self) -> int:
        return len(list(self.dir.glob("*.json"))) if self.dir.is_dir() else 0
