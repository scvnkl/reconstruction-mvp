"""Материалы и метки своего дела (задание 22).

POST   /api/cases/{id}/sources?name=…        файл телом запроса → материал с SHA-256 (201)
PATCH  /api/cases/{id}/sources/{sourceId}     подпись, тип, оговорка, вес надёжности
DELETE /api/cases/{id}/sources/{sourceId}     материал и его файл; ссылки меток снимаются (204)
POST   /api/cases/{id}/marks                  метка улики на плане (201)
PATCH  /api/cases/{id}/marks/{objectId}       перенести, переименовать, связать с материалами
DELETE /api/cases/{id}/marks/{objectId}       убрать метку (204)

Показательные дела не меняются: 403. Тип файла и дату съёмки определяет код (backend/materials.py).
"""
from __future__ import annotations

import hashlib
import os
import tempfile
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Iterator

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import ValidationError

from backend.api.deps import get_storage
from backend.auto_threads import auto_threads
from backend.materials import (
    ALLOWED_HINT, KINDS, MAX_UPLOAD_BYTES, UPLOAD_DIR, MaterialError, captured_at, check_point, clean_name, extension, kind_of,
    label_from_name, next_id, references,
)
from backend.storage import NotFound, ReadOnly, Storage, now_iso
from contracts import Case, CaseObject, MarkIn, MarkPatch, Source, SourcePatch
from contracts.models import SourceType

router = APIRouter(prefix="/api/cases")

DEMO = "Показательное дело не меняется. Материалы и метки добавляются в своё дело: создайте его из скана в реестре."
HEAD_BYTES = 4096


@contextmanager
def _edit(storage: Storage, case_id: str) -> Iterator[tuple[Case, dict[str, Any]]]:
    """(дело как модель, дело как словарь case.json). Ошибки хранилища и проверки → HTTP."""
    try:
        with storage.edit_own(case_id) as raw:
            yield Case.model_validate(raw), raw
    except NotFound as e:
        raise HTTPException(404, str(e)) from e
    except ReadOnly as e:
        raise HTTPException(403, DEMO) from e
    except MaterialError as e:
        raise HTTPException(422, str(e)) from e
    except ValidationError as e:
        first = e.errors()[0]
        raise HTTPException(422, f"дело не прошло проверку: {first.get('msg', e)}") from e


def _own(storage: Storage, case_id: str) -> None:
    try:
        if not storage.is_own(case_id):
            raise HTTPException(403, DEMO)
    except NotFound as e:
        raise HTTPException(404, str(e)) from e


def _find(raw: dict[str, Any], section: str, item_id: str) -> dict[str, Any] | None:
    return next((x for x in raw.get(section, []) if x.get("id") == item_id), None)


def _text(value: str, what: str) -> str:
    value = " ".join(value.split())
    if not value:
        raise HTTPException(422, f"{what}: пустая строка")
    return value


def _source_ids(case: Case, ids: list[str]) -> list[str]:
    """Без повторов, в том же порядке; каждого материала проверяем наличие."""
    known = {s.id for s in case.sources}
    out: list[str] = []
    for sid in ids:
        if sid not in known:
            raise HTTPException(422, f"материала {sid} нет в деле")
        if sid not in out:
            out.append(sid)
    return out


def _prune_auto(storage: Storage, case_id: str) -> None:
    """Решение человека по автонити, которой больше нет (метку отвязали от материала, материал удалён), убираем:
    иначе на схеме связей осталась бы нить к пустому месту."""
    live = {t.id for t in auto_threads(storage.load_case(case_id))}
    if all(t.origin != "algorithm" or t.id in live for t in storage.load_state(case_id).threads):
        return
    with storage.edit_state(case_id) as state:
        state.threads = [t for t in state.threads if t.origin != "algorithm" or t.id in live]


def _blocking(storage: Storage, case_id: str) -> list[Any]:
    """Нити, которые мешают удалить запись: свои и от ИИ. Автонити пересчитываются сами."""
    return [t for t in storage.load_state(case_id).threads if t.origin != "algorithm"]


def _point(case: Case, point: list[float]) -> list[float]:
    p = [float(round(v)) for v in point]  # миллиметры: точнее клика по плану всё равно не бывает
    check_point(case, p)
    return p


# --- материалы ---------------------------------------------------------------------------------------------


@router.post("/{case_id}/sources", response_model=Source, status_code=201)
async def upload_source(request: Request, case_id: str,
                        name: str = Query(min_length=1, max_length=255, description="имя файла"),
                        label: str | None = Query(default=None, max_length=200),
                        type_: SourceType | None = Query(default=None, alias="type"),
                        storage: Storage = Depends(get_storage)) -> Source:
    _own(storage, case_id)
    name = clean_name(name)
    ext = extension(name)
    if ext not in KINDS:
        raise HTTPException(422, f"файл «{name}» не принимается. Можно загрузить: {ALLOWED_HINT}")
    size = request.headers.get("content-length")
    if size and size.isdigit() and int(size) > MAX_UPLOAD_BYTES:
        raise HTTPException(413, f"файл больше {MAX_UPLOAD_BYTES // 2**20} МБ")
    folder = storage.own_media_dir(case_id, UPLOAD_DIR)
    fd, tmp_name = tempfile.mkstemp(prefix=".upload.", suffix=".tmp", dir=folder)
    tmp = Path(tmp_name)
    placed: Path | None = None  # файл, который этот запрос положил на место; при ошибке убираем
    try:
        digest, total, head = hashlib.sha256(), 0, b""
        with os.fdopen(fd, "wb") as f:
            async for chunk in request.stream():
                total += len(chunk)
                if total > MAX_UPLOAD_BYTES:
                    raise HTTPException(413, f"файл больше {MAX_UPLOAD_BYTES // 2**20} МБ")
                digest.update(chunk)
                if len(head) < HEAD_BYTES:
                    head += chunk[:HEAD_BYTES - len(head)]
                f.write(chunk)
            f.flush()
            os.fsync(f.fileno())
        if total == 0:
            raise HTTPException(422, f"файл «{name}» пустой")
        try:
            kind = kind_of(name, head)
        except MaterialError as e:
            raise HTTPException(422, str(e)) from e
        sha = digest.hexdigest()
        with _edit(storage, case_id) as (case, raw):
            dup = next((s for s in case.sources if s.sha256 == sha), None)
            if dup is not None:
                raise HTTPException(409, f"этот файл уже есть в деле: «{dup.label}» ({dup.id})")
            final = folder / f"{sha[:16]}.{ext}"
            if not final.exists():
                placed = final
            os.replace(tmp, final)
            with final.open("rb") as f:
                when = captured_at(kind, ext, f)
            source = Source(
                id=next_id(case, "src"), label=_text(label, "подпись") if label else label_from_name(name),
                type=type_ or kind.type, asset=f"media/{UPLOAD_DIR}/{final.name}", capturedAt=when,
                sha256=sha, bytes=total, fileName=name, addedAt=now_iso(),
            )
            raw.setdefault("sources", []).append(source.model_dump(by_alias=True, exclude_none=True))
    except BaseException:
        if placed is not None:
            placed.unlink(missing_ok=True)
        raise
    finally:
        tmp.unlink(missing_ok=True)
    storage.log_event(case_id, "source_added", sourceId=source.id, type=source.type, sha256=sha, bytes=total)
    return source


@router.patch("/{case_id}/sources/{source_id}", response_model=Source)
def patch_source(case_id: str, source_id: str, body: SourcePatch, storage: Storage = Depends(get_storage)) -> Source:
    changes = body.model_dump(exclude_none=True)
    with _edit(storage, case_id) as (_case, raw):
        item = _find(raw, "sources", source_id)
        if item is None:
            raise HTTPException(404, f"материала {source_id} нет в деле")
        for key, value in changes.items():
            if key == "label":
                item[key] = _text(value, "подпись")
            elif key == "caveat" and not value.strip():
                item.pop("caveat", None)
            elif key == "caveat":
                item[key] = " ".join(value.split())
            else:
                item[key] = value
        result = Source.model_validate(item)
    storage.log_event(case_id, "source_changed", sourceId=source_id, fields=sorted(changes))
    return result


@router.delete("/{case_id}/sources/{source_id}", status_code=204, response_class=Response)
def delete_source(case_id: str, source_id: str, storage: Storage = Depends(get_storage)) -> Response:
    _own(storage, case_id)
    threads = _blocking(storage, case_id)
    with _edit(storage, case_id) as (case, raw):
        source = case.get("sources", source_id)
        if source is None:
            raise HTTPException(404, f"материала {source_id} нет в деле")
        refs = references(case, source_id, threads, skip=("objects", "sourceIds"))
        if refs:
            raise HTTPException(409, f"материал «{source.label}» нельзя удалить: на него ссылаются {', '.join(refs)}. "
                                     "Сначала уберите эти ссылки.")
        raw["sources"] = [s for s in raw["sources"] if s.get("id") != source_id]
        unlinked = []
        for o in raw.get("objects", []):
            if source_id in o.get("sourceIds", []):
                o["sourceIds"] = [x for x in o["sourceIds"] if x != source_id]
                unlinked.append(o["id"])
        shared = any(s.get("asset") == source.asset for s in raw["sources"])
    if source.asset and source.asset.startswith(f"media/{UPLOAD_DIR}/") and not shared:
        try:
            storage.media_path(case_id, source.asset).unlink(missing_ok=True)
        except NotFound:
            pass  # файла уже нет — удалять нечего
    _prune_auto(storage, case_id)
    storage.log_event(case_id, "source_deleted", sourceId=source_id, sha256=source.sha256, unlinkedFrom=unlinked)
    return Response(status_code=204)


# --- метки улик -----------------------------------------------------------------------------------------------


@router.post("/{case_id}/marks", response_model=CaseObject, status_code=201)
def create_mark(case_id: str, body: MarkIn, storage: Storage = Depends(get_storage)) -> CaseObject:
    with _edit(storage, case_id) as (case, raw):
        mark = CaseObject(
            id=next_id(case, "mark"), label=_text(body.label, "название метки"), kind="item",
            pointMm=_point(case, body.pointMm), sourceIds=_source_ids(case, body.sourceIds),
            note=(" ".join(body.note.split()) or None) if body.note else None,
        )
        raw.setdefault("objects", []).append(mark.model_dump(by_alias=True, exclude_none=True))
    storage.log_event(case_id, "mark_added", objectId=mark.id, pointMm=mark.pointMm, sourceIds=mark.sourceIds)
    return mark


def _mark(raw: dict[str, Any], object_id: str) -> dict[str, Any]:
    item = _find(raw, "objects", object_id)
    if item is None or item.get("kind", "item") != "item":
        raise HTTPException(404, f"метки {object_id} нет в деле")
    return item


@router.patch("/{case_id}/marks/{object_id}", response_model=CaseObject)
def patch_mark(case_id: str, object_id: str, body: MarkPatch, storage: Storage = Depends(get_storage)) -> CaseObject:
    changes = body.model_dump(exclude_none=True)
    with _edit(storage, case_id) as (case, raw):
        item = _mark(raw, object_id)
        if "label" in changes:
            item["label"] = _text(changes["label"], "название метки")
        if "pointMm" in changes:
            item["pointMm"] = _point(case, changes["pointMm"])
        if "sourceIds" in changes:
            item["sourceIds"] = _source_ids(case, changes["sourceIds"])
        if "note" in changes:
            note = " ".join(changes["note"].split())
            if note:
                item["note"] = note
            else:
                item.pop("note", None)
        result = CaseObject.model_validate(item)
    _prune_auto(storage, case_id)
    storage.log_event(case_id, "mark_changed", objectId=object_id, fields=sorted(changes))
    return result


@router.delete("/{case_id}/marks/{object_id}", status_code=204, response_class=Response)
def delete_mark(case_id: str, object_id: str, storage: Storage = Depends(get_storage)) -> Response:
    _own(storage, case_id)
    threads = _blocking(storage, case_id)
    with _edit(storage, case_id) as (case, raw):
        item = _mark(raw, object_id)
        refs = references(case, object_id, threads)
        if refs:
            raise HTTPException(409, f"метку «{item.get('label')}» нельзя удалить: на неё ссылаются {', '.join(refs)}. "
                                     "Сначала уберите эти ссылки.")
        raw["objects"] = [o for o in raw["objects"] if o.get("id") != object_id]
    _prune_auto(storage, case_id)
    storage.log_event(case_id, "mark_deleted", objectId=object_id)
    return Response(status_code=204)
