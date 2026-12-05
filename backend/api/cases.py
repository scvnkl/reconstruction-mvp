"""Дела, медиа, журнал, раскладка доски и уточнения."""
from __future__ import annotations

import mimetypes

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import FileResponse

from backend.agents import audit
from backend.api.deps import case_or_404, get_settings, get_storage, unprocessable
from backend.config import Settings
from backend.storage import NotFound, Storage
from contracts import CardPosition, CaseSummary, CaseView, Clarification, RunsResponse, claim_ref_errors

router = APIRouter(prefix="/api/cases")

mimetypes.add_type("application/json", ".json")
mimetypes.add_type("model/gltf-binary", ".glb")
mimetypes.add_type("model/gltf+json", ".gltf")
mimetypes.add_type("application/octet-stream", ".ply")
mimetypes.add_type("application/octet-stream", ".splat")
mimetypes.add_type("image/heic", ".heic")
mimetypes.add_type("image/heif", ".heif")
mimetypes.add_type("image/webp", ".webp")
mimetypes.add_type("video/quicktime", ".mov")
mimetypes.add_type("video/webm", ".webm")
mimetypes.add_type("audio/mp4", ".m4a")
mimetypes.add_type("text/markdown", ".md")


@router.get("", response_model=list[CaseSummary])
def list_cases(storage: Storage = Depends(get_storage)) -> list[CaseSummary]:
    return storage.summaries()


@router.get("/{case_id}", response_model=CaseView, response_model_by_alias=True)
def get_case(case_id: str, storage: Storage = Depends(get_storage)) -> CaseView:
    case_or_404(storage, case_id)
    return storage.view(case_id)


@router.get("/{case_id}/media/{path:path}")
def get_media(case_id: str, path: str, storage: Storage = Depends(get_storage)) -> FileResponse:
    """Только cases/<id>/media и cases/<id>/spectra. ../ и truth/ — 404, как и несуществующий файл."""
    try:
        file = storage.media_path(case_id, path)
    except NotFound as e:
        raise HTTPException(404, str(e)) from e
    media_type = mimetypes.guess_type(file.name)[0] or "application/octet-stream"
    # nosniff: браузер не угадывает тип по содержимому — загруженный файл не станет страницей
    return FileResponse(file, media_type=media_type, headers={"X-Content-Type-Options": "nosniff"})


@router.get("/{case_id}/runs", response_model=RunsResponse)
def get_runs(case_id: str, storage: Storage = Depends(get_storage), settings: Settings = Depends(get_settings)) -> RunsResponse:
    case_or_404(storage, case_id)
    runs = audit.read_runs(settings.var_dir, case_id)
    return RunsResponse(runs=runs, summary=audit.guard_summary(runs), events=storage.read_events(case_id))


@router.put("/{case_id}/card-positions", response_model=dict[str, CardPosition])
def put_card_positions(case_id: str, positions: dict[str, CardPosition],
                       storage: Storage = Depends(get_storage)) -> dict[str, CardPosition]:
    """Раскладка доски целиком. Не журналируется: это не решение по делу."""
    case_or_404(storage, case_id)
    with storage.edit_state(case_id) as state:
        state.cardPositions = positions
    return positions


@router.put("/{case_id}/clarifications", response_model=list[Clarification])
def put_clarifications(case_id: str, items: list[Clarification],
                       storage: Storage = Depends(get_storage)) -> list[Clarification]:
    """Утверждения из показаний, принятые человеком после разбора (черновик ИИ сам ничего не записывает)."""
    case = case_or_404(storage, case_id)
    errors = []
    if len({c.id for c in items}) != len(items):
        errors.append("ID уточнений повторяются")
    for c in items:
        if c.statementId and case.get("statements", c.statementId) is None:
            errors.append(f"{c.id}: показание {c.statementId} не найдено")
        errors += [f"{c.id}: {e}" for e in claim_ref_errors(case, c.claim)]
    if errors:
        raise unprocessable(errors)
    with storage.edit_state(case_id) as state:
        state.clarifications = items
    storage.log_event(case_id, "clarifications_saved", count=len(items), ids=[c.id for c in items])
    return items
