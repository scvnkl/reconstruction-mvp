"""Учебный пример для показа без модели: версии, проверки и уточнённые утверждения из cases/<id>/fixtures/.

Это не истина (truth/ не читается) и не ответы: поля expected не отдаются. Интерфейс сам отправляет пример
в PUT hypotheses и PUT clarifications, поэтому действуют обычные проверки ссылок и журнал.
"""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, HTTPException

from backend.api.deps import case_or_404, get_storage
from backend.storage import Storage
from contracts import Clarification, HypothesesUpdate

router = APIRouter(prefix="/api/cases/{case_id}/examples")


def _fixture(storage: Storage, case_id: str, name: str) -> dict[str, Any]:
    case_or_404(storage, case_id)
    path: Path = storage.case_dir(case_id) / "fixtures" / name
    if not path.is_file():
        raise HTTPException(404, "учебного примера для этого дела нет")
    return json.loads(path.read_text(encoding="utf-8"))


@router.get("/hypotheses", response_model=HypothesesUpdate, response_model_by_alias=True)
def example_hypotheses(case_id: str, storage: Storage = Depends(get_storage)) -> HypothesesUpdate:
    data = _fixture(storage, case_id, "hypotheses.json")
    return HypothesesUpdate.model_validate({"hypotheses": data["hypotheses"], "checks": data["checks"]})


@router.get("/clarifications", response_model=list[Clarification], response_model_by_alias=True)
def example_clarifications(case_id: str, storage: Storage = Depends(get_storage)) -> list[Clarification]:
    """Только утверждения из показаний (statementId задан): служебные проверки иерархии мест не нужны."""
    data = _fixture(storage, case_id, "claims.json")
    return [Clarification.model_validate({"id": f"cl_{t['id']}", "statementId": t["statementId"], "quote": t["quote"],
                                          "claim": t["claim"], "note": t.get("clarified")})
            for t in data["tests"] if t.get("statementId")]
