"""Нити: создать (человек), подтвердить или отклонить (нить от ИИ или алгоритма), удалить свою. Всё — в журнал."""
from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Response

from backend.api.deps import case_or_404, get_storage, unprocessable
from backend.storage import Storage, now_iso
from contracts import Case, CaseState, Thread, ThreadCreate, ThreadUpdate

router = APIRouter(prefix="/api/cases/{case_id}/threads")


def _card_ids(case: Case, state: CaseState) -> set[str]:
    """Что может быть концом нити: любая запись дела и принятая версия."""
    return set(case.index()) | {h.id for h in state.hypotheses}


def _new_id(taken: set[str]) -> str:
    n = 1
    while f"th_user_{n}" in taken:
        n += 1
    return f"th_user_{n}"


@router.post("", response_model=Thread, response_model_by_alias=True, status_code=201)
def create_thread(case_id: str, body: ThreadCreate, storage: Storage = Depends(get_storage)) -> Thread:
    case = case_or_404(storage, case_id)
    with storage.edit_state(case_id) as state:
        cards = _card_ids(case, state)
        missing = [x for x in (body.from_, body.to) if x not in cards]
        if missing:
            raise unprocessable(f"нет карточки с ID: {', '.join(missing)}")
        if body.from_ == body.to:
            raise unprocessable("нить должна соединять две разные карточки")
        taken = {t.id for t in storage.threads(case, state)} | set(case.index())
        thread = Thread.model_validate({
            "id": _new_id(taken), "from": body.from_, "to": body.to, "kind": body.kind, "origin": "human",
            "status": "confirmed", "note": body.note, "confirmedBy": body.author, "confirmedAt": now_iso(),
        })
        state.threads.append(thread)
    storage.log_event(case_id, "thread_created", threadId=thread.id, by=body.author,
                      thread=thread.model_dump(mode="json", by_alias=True))
    return thread


@router.patch("/{thread_id}", response_model=Thread, response_model_by_alias=True)
def update_thread(case_id: str, thread_id: str, body: ThreadUpdate, storage: Storage = Depends(get_storage)) -> Thread:
    case = case_or_404(storage, case_id)
    with storage.edit_state(case_id) as state:
        current = next((t for t in storage.threads(case, state) if t.id == thread_id), None)
        if current is None:
            raise HTTPException(404, "нить не найдена")
        data = current.model_dump(by_alias=True)
        if body.status is not None:
            if current.origin == "human":
                raise HTTPException(409, "нить человека не подтверждают и не отклоняют: её можно удалить")
            data.update(status=body.status, confirmedBy=body.author, confirmedAt=now_iso())
        if body.note is not None:
            data["note"] = body.note
        try:
            updated = Thread.model_validate(data)
        except ValueError as e:
            raise unprocessable(str(e)) from e
        state.threads = [t for t in state.threads if t.id != thread_id] + [updated]
    storage.log_event(case_id, "thread_updated", threadId=thread_id, by=body.author,
                      before=current.status, after=updated.status, origin=current.origin, kind=current.kind,
                      noteChanged=body.note is not None)
    return updated


@router.delete("/{thread_id}", status_code=204)
def delete_thread(case_id: str, thread_id: str, storage: Storage = Depends(get_storage)) -> Response:
    """Удалить можно только нить человека из состояния. Нить ИИ или алгоритма отклоняют, нить из case.json не трогают."""
    case = case_or_404(storage, case_id)
    with storage.edit_state(case_id) as state:
        own = next((t for t in state.threads if t.id == thread_id), None)
        if own is None:
            exists = any(t.id == thread_id for t in storage.threads(case, state))
            raise HTTPException(403 if exists else 404,
                                "эту нить нельзя удалить: она из материалов дела" if exists else "нить не найдена")
        if own.origin != "human" or any(t.id == thread_id for t in case.board.threads):
            raise HTTPException(403, "удалить можно только свою нить; нить ИИ или алгоритма отклоните")
        state.threads = [t for t in state.threads if t.id != thread_id]
    storage.log_event(case_id, "thread_deleted", threadId=thread_id,
                      thread=own.model_dump(mode="json", by_alias=True))
    return Response(status_code=204)
