"""Сервер «Нити»: API из PROJECT.md и собранный интерфейс web/dist с того же адреса.

    uvicorn backend.app:app --reload

Тесты собирают своё приложение: create_app(settings) с временным каталогом var/.
"""
from __future__ import annotations

from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.responses import FileResponse

from backend.agents.llm import LlmClient
from backend.api import analysis, cases, examples, experts, report, threads
from backend.api.deps import get_settings
from backend.config import Settings
from backend.storage import Storage
from contracts import Health


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or Settings.from_env()
    app = FastAPI(title="Нить", version="0.2.0")
    app.state.settings = settings
    app.state.storage = Storage(settings.cases_dir, settings.var_dir)

    @app.get("/api/health", response_model=Health)
    def health(s: Settings = Depends(get_settings)) -> Health:
        return Health(llm={
            "provider": s.llm_provider,
            "model": s.llm_model,
            "mode": s.llm_mode,
            "available": LlmClient(s).available() if s.llm_enabled else False,
            # Роли со своей моделью (одна модель — одна роль). Ключ сюда не попадает.
            "roles": {
                role: {
                    "provider": rs.llm_provider, "model": rs.llm_model,
                    "available": LlmClient(rs).available() if rs.llm_enabled else False,
                }
                for role in s.llm_roles
                for rs in [s.for_role(role)]
            },
        })

    for module in (cases, threads, experts, analysis, report, examples):
        app.include_router(module.router)

    _mount_web(app, settings)
    return app


def _mount_web(app: FastAPI, settings: Settings) -> None:
    """Раздача web/dist: файл, если он есть, иначе index.html (маршруты интерфейса). /api/* сюда не попадает."""
    dist = settings.web_dist.resolve()

    @app.get("/{path:path}", include_in_schema=False)
    def web(path: str, request: Request) -> FileResponse:
        if path == "api" or path.startswith("api/"):
            raise HTTPException(404, "нет такого метода API")
        index = dist / "index.html"
        if not index.is_file():
            raise HTTPException(404, "интерфейс не собран: cd web && npm run build")
        target = (dist / path).resolve() if path else index
        if path and target.is_relative_to(dist) and target.is_file():
            return FileResponse(target)
        return FileResponse(index)


app = create_app()
