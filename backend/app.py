"""Сервер «Нити»: API из PROJECT.md и собранный интерфейс web/dist с того же адреса.

    uvicorn backend.app:app --reload

Тесты собирают своё приложение: create_app(settings) с временным каталогом var/.
"""
from __future__ import annotations

import logging
import time

from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse

from backend import logs
from backend.agents.llm import LlmClient
from backend.api import analysis, cases, examples, experts, materials, own, report, scene_edit, stream, threads
from backend.api.deps import get_settings
from backend.config import Settings
from backend.storage import Storage
from contracts import ClientErrorAck, ClientErrorReport, Health


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or Settings.from_env()
    app = FastAPI(title="Нить", version="0.2.0")
    app.state.settings = settings
    app.state.storage = Storage(settings.cases_dir, settings.var_dir)
    logs.setup_logging(settings.var_dir, _secrets(settings))

    @app.middleware("http")
    async def journal(request: Request, call_next):
        """Каждый запрос к API — строка журнала; необработанная ошибка — стек в журнал и код ошибки в ответ."""
        if not request.url.path.startswith("/api/"):
            return await call_next(request)
        started = time.perf_counter()
        try:
            response = await call_next(request)
        except Exception:  # noqa: BLE001
            eid = logs.new_error_id()
            logs.event(logging.ERROR, "server_error", f"{request.method} {request.url.path}: необработанная ошибка",
                       exc=True, errorId=eid, method=request.method, path=request.url.path)
            return JSONResponse({"detail": f"Внутренняя ошибка сервера (код {eid}). Подробности — в журнале var/logs/nit.log.",
                                 "errorId": eid}, status_code=500)
        code = response.status_code
        level = logging.ERROR if code >= 500 else logging.WARNING if code >= 400 else logging.INFO
        logs.event(level, "request", f"{request.method} {request.url.path} → {code}", method=request.method,
                   path=request.url.path, status=code, ms=int((time.perf_counter() - started) * 1000))
        return response

    @app.post("/api/logs/client", response_model=ClientErrorAck)
    def client_error(body: ClientErrorReport) -> ClientErrorAck:
        """Ошибка интерфейса: в журнал сервера, чтобы разбирать её вместе с ошибками сервера."""
        eid = logs.new_error_id()
        logs.event(logging.ERROR, "web_error", body.message, source="web", errorId=eid, where=body.where,
                   caseId=body.caseId, url=body.url, stack=body.stack)
        return ClientErrorAck(errorId=eid)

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

    for module in (own, materials, scene_edit, cases, threads, experts, stream, analysis, report, examples):
        app.include_router(module.router)

    _mount_web(app, settings)
    return app


def _secrets(settings: Settings) -> list[str]:
    """Значения ключей из настроек: журнал закрывает их, даже если они попадут в текст ошибки."""
    return [settings.llm_api_key, *(r.api_key for r in settings.llm_roles.values())]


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
