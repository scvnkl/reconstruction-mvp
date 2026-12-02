"""Каркас FastAPI (задание 01). Остальные эндпоинты добавляют задания 06 и 09 в backend/api/.

    uvicorn backend.app:app --reload
"""
from __future__ import annotations

import re
from pathlib import Path

from fastapi import FastAPI, HTTPException

from backend.config import Settings
from contracts import CaseState, CaseSummary, CaseView, Health, load_case
from contracts.io import CASE_FILE

CASE_ID = re.compile(r"^[A-Za-z0-9_\-]{1,64}$")

settings = Settings.from_env()
app = FastAPI(title="Нить", version="0.1.0")


def _case_path(case_id: str) -> Path:
    """Путь к case.json. ID проверяется по шаблону: никаких «../» и обращений к truth/."""
    if not CASE_ID.match(case_id) or case_id == "truth":
        raise HTTPException(404, "дело не найдено")
    path = settings.cases_dir / case_id / CASE_FILE
    if not path.is_file():
        raise HTTPException(404, "дело не найдено")
    return path


@app.get("/api/health", response_model=Health)
def health() -> Health:
    # Доступность модели проверяет задание 05 (backend/agents/llm.py); здесь — только настройки
    return Health(llm={
        "provider": settings.llm_provider,
        "model": settings.llm_model,
        "mode": settings.llm_mode,
        "available": False if not settings.llm_enabled else None,
    })


@app.get("/api/cases", response_model=list[CaseSummary])
def list_cases() -> list[CaseSummary]:
    out = []
    for path in sorted(settings.cases_dir.glob(f"*/{CASE_FILE}")):
        case = load_case(path)
        out.append(CaseSummary(id=case.id, title=case.title, schemaVersion=case.schemaVersion))
    return out


@app.get("/api/cases/{case_id}", response_model=CaseView, response_model_by_alias=True)
def get_case(case_id: str) -> CaseView:
    case = load_case(_case_path(case_id))
    # Состояние пользователя (var/<caseId>/state.json) подключает задание 06
    return CaseView(case=case, state=CaseState())
