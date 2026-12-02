"""Загрузка промптов из prompts/<имя>.md. Первая строка — `<!-- version: имя-N -->`."""
from __future__ import annotations

import json
import re
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Any

PROMPTS_DIR = Path(__file__).parent / "prompts"
_VERSION = re.compile(r"^<!--\s*version:\s*([\w.\-]+)\s*-->\s*\n")


@dataclass(frozen=True)
class Prompt:
    name: str
    version: str
    body: str

    def render(self, schema: dict[str, Any]) -> str:
        """Подставить JSON-схему ответа вместо {{schema}}."""
        return self.body.replace("{{schema}}", json.dumps(schema, ensure_ascii=False, separators=(",", ":")))


@lru_cache(maxsize=None)
def load_prompt(name: str) -> Prompt:
    text = (PROMPTS_DIR / f"{name}.md").read_text(encoding="utf-8")
    m = _VERSION.match(text)
    if not m:
        raise ValueError(f"prompts/{name}.md: первая строка должна быть <!-- version: {name}-N -->")
    return Prompt(name, m.group(1), text[m.end():].strip())
