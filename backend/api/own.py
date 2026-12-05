"""Свои дела (задание 21): новое дело из скана помещения и удаление своего дела.

Скан приходит телом запроса целиком (zip .nitscan или scan.json), название — в параметре title.
Комнату строит код (backend/scan), модель здесь не участвует. Показательные дела не меняются.
"""
from __future__ import annotations

import hashlib

from fastapi import APIRouter, Depends, HTTPException, Query, Request

from backend.api.deps import get_storage
from backend.scan import ScanError, build_case, read_package
from backend.scan.package import MAX_PACKAGE_BYTES
from backend.storage import NotFound, ReadOnly, Storage
from contracts import Case, CaseSummary, ScanImportResponse

router = APIRouter(prefix="/api/cases")


def _new_id(storage: Storage, blob: bytes, title: str) -> str:
    base = "own-" + hashlib.sha256(blob + title.encode("utf-8")).hexdigest()[:8]
    taken = set(storage.case_ids())
    cid, n = base, 1
    while cid in taken:
        n += 1
        cid = f"{base}-{n}"
    return cid


@router.post("/import-scan", response_model=ScanImportResponse, status_code=201)
async def import_scan(request: Request, title: str = Query(min_length=1, max_length=120),
                      storage: Storage = Depends(get_storage)) -> ScanImportResponse:
    size = request.headers.get("content-length")
    if size and size.isdigit() and int(size) > MAX_PACKAGE_BYTES:
        raise HTTPException(413, "пакет больше 400 МБ")
    blob = await request.body()
    if not blob:
        raise HTTPException(422, "пустой файл: выберите пакет .nitscan из «Нить.Скан»")
    title = " ".join(title.split())
    try:
        pkg, frames, extra = read_package(blob)
        cid = _new_id(storage, blob, title)
        raw, report = build_case(pkg, frames, cid, title)
        case = Case.model_validate(raw)
    except ScanError as e:
        raise HTTPException(422, str(e)) from e
    # исходный скан хранится рядом с делом: по нему можно пересобрать комнату новой версией импорта
    files = {"scan/scan.json": pkg.model_dump_json(indent=1).encode("utf-8")}
    files |= {f"scan/{name}": b for name, b in frames.items()}
    files |= {f"scan/{name}": b for name, b in extra.items()}
    storage.create_own(case, files)
    storage.log_event(cid, "case_created_from_scan", walls=report.walls, objects=report.objects,
                      furniture=report.furniture, frames=report.frames, sha256=hashlib.sha256(blob).hexdigest())
    return ScanImportResponse(case=CaseSummary(id=cid, title=case.title, schemaVersion=case.schemaVersion, own=True),
                              report=report)


@router.delete("/{case_id}", status_code=204)
def delete_case(case_id: str, storage: Storage = Depends(get_storage)) -> None:
    try:
        storage.delete_own(case_id)
    except NotFound as e:
        raise HTTPException(404, str(e)) from e
    except ReadOnly as e:
        raise HTTPException(403, "Показательное дело не удаляется и не меняется") from e
