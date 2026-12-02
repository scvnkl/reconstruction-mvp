"""Настройки сервера из переменных окружения. Таблица — в docs/architecture.md, пример — .env.example."""
from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path
from typing import Literal

ROOT = Path(__file__).resolve().parent.parent


def _load_dotenv(path: Path) -> None:
    """Простейшее чтение .env без зависимостей. Уже заданные переменные окружения не перезаписываются."""
    if not path.is_file():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


@dataclass(frozen=True)
class Settings:
    llm_provider: Literal["ollama", "openai_compat", "off"]
    llm_base_url: str
    llm_model: str
    llm_mode: Literal["live", "cache", "off"]
    llm_timeout_s: float
    cases_dir: Path
    var_dir: Path
    web_dist: Path

    @classmethod
    def from_env(cls) -> "Settings":
        _load_dotenv(ROOT / ".env")
        env = os.environ.get
        provider = env("LLM_PROVIDER", "ollama")
        mode = env("LLM_MODE", "live")
        if provider not in ("ollama", "openai_compat", "off"):
            raise ValueError(f"LLM_PROVIDER: ожидается ollama | openai_compat | off, а не {provider!r}")
        if mode not in ("live", "cache", "off"):
            raise ValueError(f"LLM_MODE: ожидается live | cache | off, а не {mode!r}")
        return cls(
            llm_provider=provider,  # type: ignore[arg-type]
            llm_base_url=env("LLM_BASE_URL", "http://localhost:11434"),
            llm_model=env("LLM_MODEL", "qwen3:8b"),
            llm_mode=mode,  # type: ignore[arg-type]
            llm_timeout_s=float(env("LLM_TIMEOUT_S", "60")),
            cases_dir=Path(env("NIT_CASES_DIR", str(ROOT / "cases"))),
            var_dir=Path(env("NIT_VAR_DIR", str(ROOT / "var"))),
            web_dist=ROOT / "web" / "dist",
        )

    @property
    def llm_enabled(self) -> bool:
        return self.llm_provider != "off" and self.llm_mode != "off"
