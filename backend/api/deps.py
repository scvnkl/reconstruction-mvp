"""Зависимости FastAPI: настройки, хранилище, среда агентов. Тесты подменяют их через app.dependency_overrides."""
from __future__ import annotations

from fastapi import HTTPException, Request

from backend.agents.llm import LlmClient
from backend.agents.runner import Runtime
from backend.config import Settings
from backend.storage import NotFound, Storage
from contracts import Case


def get_settings(request: Request) -> Settings:
    return request.app.state.settings


def get_storage(request: Request) -> Storage:
    return request.app.state.storage


def get_runtime(request: Request) -> Runtime:
    """Клиент модели и каталог var/. Недоступная модель — не ошибка: агенты вернут ручной режим."""
    settings: Settings = request.app.state.settings
    return Runtime(LlmClient(settings), settings.var_dir)


def case_or_404(storage: Storage, case_id: str) -> Case:
    try:
        return storage.load_case(case_id)
    except NotFound as e:
        raise HTTPException(404, str(e)) from e


def unprocessable(message: str | list[str]) -> HTTPException:
    return HTTPException(422, message)
