"""Настройки сервера из переменных окружения. Таблица — в docs/architecture.md, пример — .env.example."""
from __future__ import annotations

import os
from dataclasses import dataclass, field, replace
from pathlib import Path
from typing import Literal

ROOT = Path(__file__).resolve().parent.parent

# Роли ИИ. Одна модель — одна роль: у каждой роли могут быть свои провайдер, адрес, модель и ключ.
ROLES = ("bpa", "chem", "parse", "detective")
PROVIDERS = ("ollama", "openai_compat", "off")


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
class RoleLlm:
    """Модель одной роли. Ключ не печатается в repr и не пишется ни в журнал, ни в кэш."""

    provider: Literal["ollama", "openai_compat", "off"]
    base_url: str
    model: str
    timeout_s: float
    api_key: str = field(default="", repr=False)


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
    # Ключ облачного API (LLM_API_KEY). Пустой — заголовок Authorization не отправляется (локальная модель).
    llm_api_key: str = field(default="", repr=False)
    # Переопределения по ролям: LLM_DETECTIVE_PROVIDER, LLM_DETECTIVE_MODEL… Роли без своих настроек берут общие.
    llm_roles: dict[str, RoleLlm] = field(default_factory=dict)

    @classmethod
    def from_env(cls) -> "Settings":
        _load_dotenv(ROOT / ".env")
        env = os.environ.get
        provider = env("LLM_PROVIDER", "ollama")
        mode = env("LLM_MODE", "live")
        if provider not in PROVIDERS:
            raise ValueError(f"LLM_PROVIDER: ожидается ollama | openai_compat | off, а не {provider!r}")
        if mode not in ("live", "cache", "off"):
            raise ValueError(f"LLM_MODE: ожидается live | cache | off, а не {mode!r}")
        base = cls(
            llm_provider=provider,  # type: ignore[arg-type]
            llm_base_url=env("LLM_BASE_URL", "http://localhost:11434"),
            llm_model=env("LLM_MODEL", "qwen3:8b"),
            llm_mode=mode,  # type: ignore[arg-type]
            llm_timeout_s=float(env("LLM_TIMEOUT_S", "60")),
            cases_dir=Path(env("NIT_CASES_DIR", str(ROOT / "cases"))),
            var_dir=Path(env("NIT_VAR_DIR", str(ROOT / "var"))),
            web_dist=ROOT / "web" / "dist",
            llm_api_key=env("LLM_API_KEY", ""),
        )
        return replace(base, llm_roles=_roles_from_env(base))

    @property
    def llm_enabled(self) -> bool:
        return self.llm_provider != "off" and self.llm_mode != "off"

    def for_role(self, role: str) -> "Settings":
        """Настройки, которыми работает роль: её переопределения поверх общих. Режим LLM_MODE — общий."""
        r = self.llm_roles.get(role)
        if r is None:
            return self
        return replace(self, llm_provider=r.provider, llm_base_url=r.base_url, llm_model=r.model,
                       llm_timeout_s=r.timeout_s, llm_api_key=r.api_key, llm_roles={})


def _roles_from_env(base: Settings) -> dict[str, RoleLlm]:
    env = os.environ.get
    roles: dict[str, RoleLlm] = {}
    for role in ROLES:
        p = f"LLM_{role.upper()}_"
        names = ("PROVIDER", "BASE_URL", "MODEL", "TIMEOUT_S", "API_KEY")
        if not any(env(p + n) for n in names):
            continue
        provider = env(p + "PROVIDER") or base.llm_provider
        if provider not in PROVIDERS:
            raise ValueError(f"{p}PROVIDER: ожидается ollama | openai_compat | off, а не {provider!r}")
        roles[role] = RoleLlm(
            provider=provider,  # type: ignore[arg-type]
            base_url=env(p + "BASE_URL") or base.llm_base_url,
            model=env(p + "MODEL") or base.llm_model,
            timeout_s=float(env(p + "TIMEOUT_S") or base.llm_timeout_s),
            api_key=env(p + "API_KEY") or base.llm_api_key,
        )
    return roles
