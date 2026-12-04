"""Потоковые варианты долгих запросов к ИИ: text/event-stream (SSE).

Тот же метод, что и обычный, но по ходу работы сервер шлёт события AgentEvent:
  stage  — этап («модель пишет ответ», повтор после стража);
  delta  — кусочек текста модели по мере генерации (kind: answer — ответ, think — рассуждение);
  guard  — решение стража по попытке;
  result — итог: ровно то тело, что вернул бы обычный метод;
  error  — ошибка с HTTP-кодом и, для 500, кодом записи в журнале.
Интерфейс показывает текст сразу, а не после минуты ожидания. Сохраняет и решает всё то же, что обычный метод.
Потоком идут детектив (версии, сверка) и эксперты (брызги, химия): одна лента, один порядок проверки.
"""
from __future__ import annotations

import json
import logging
import queue
import threading
from typing import Any, Callable, Iterator

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from backend import logs
from backend.agents import progress
from backend.agents.runner import Runtime
from backend.api import experts
from backend.api.deps import get_runtime, get_storage
from backend.storage import Storage
from contracts import BpaRequest, ChemRequest, ReviewRequest

router = APIRouter(prefix="/api/cases/{case_id}")

PING_S = 15.0


def _frame(ev: dict[str, Any]) -> str:
    return f"event: {ev['type']}\ndata: {json.dumps(ev, ensure_ascii=False)}\n\n"


def sse(work: Callable[[], BaseModel], what: str) -> StreamingResponse:
    """Выполнить work() в отдельном потоке и отдавать его события по мере появления."""
    q: queue.Queue[dict[str, Any] | None] = queue.Queue()

    def run() -> None:
        with progress.streaming(q.put):
            try:
                q.put({"type": "result", "data": work().model_dump(by_alias=True, mode="json")})
            except HTTPException as e:
                q.put({"type": "error", "status": e.status_code, "detail": str(e.detail)})
            except Exception:  # noqa: BLE001 — в поток уходит код ошибки, стек — в журнал
                eid = logs.new_error_id()
                logs.event(logging.ERROR, "server_error", f"ошибка в потоке «{what}»", exc=True, errorId=eid)
                q.put({"type": "error", "status": 500, "errorId": eid,
                       "detail": f"Внутренняя ошибка сервера (код {eid}). Подробности — в журнале var/logs/nit.log."})
            finally:
                q.put(None)

    threading.Thread(target=run, name=f"sse-{what}", daemon=True).start()

    def events() -> Iterator[str]:
        while True:
            try:
                ev = q.get(timeout=PING_S)
            except queue.Empty:
                yield ": ping\n\n"  # соединение живо, пока модель думает
                continue
            if ev is None:
                return
            yield _frame(ev)

    return StreamingResponse(events(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


@router.post("/detective/propose/stream")
def detective_stream(case_id: str, storage: Storage = Depends(get_storage), rt: Runtime = Depends(get_runtime)) -> StreamingResponse:
    """Как POST /detective/propose, но потоком: версии видны по мере того, как модель их пишет."""
    return sse(lambda: experts.detective(case_id, storage, rt), "detective")


@router.post("/detective/review/stream")
def review_stream(case_id: str, body: ReviewRequest, storage: Storage = Depends(get_storage),
                  rt: Runtime = Depends(get_runtime)) -> StreamingResponse:
    """Как POST /detective/review, но потоком."""
    return sse(lambda: experts.detective_review(case_id, body, storage, rt), "review")


@router.post("/experts/bpa/stream")
def bpa_stream(case_id: str, body: BpaRequest, storage: Storage = Depends(get_storage),
               rt: Runtime = Depends(get_runtime)) -> StreamingResponse:
    """Как POST /experts/bpa, но потоком: толкование эксперта видно по мере того, как модель его пишет."""
    return sse(lambda: experts.run_bpa(case_id, body, storage, rt), "bpa")


@router.post("/experts/chem/stream")
def chem_stream(case_id: str, body: ChemRequest, storage: Storage = Depends(get_storage),
                rt: Runtime = Depends(get_runtime)) -> StreamingResponse:
    """Как POST /experts/chem, но потоком."""
    return sse(lambda: experts.run_chem(case_id, body, storage, rt), "chem")
