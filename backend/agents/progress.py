"""Ход работы агента для потокового вывода (SSE): этапы, кусочки ответа модели, решение стража.

Агенты и адаптер модели не знают, слушает ли кто-нибудь: они зовут emit(...), а запрос с потоком
(backend/api/stream.py) на время работы ставит приёмник через streaming(...). Без приёмника emit ничего не делает,
поэтому обычные запросы и тесты работают как раньше.
"""
from __future__ import annotations

from contextlib import contextmanager
from contextvars import ContextVar
from typing import Any, Callable, Iterator

Sink = Callable[[dict[str, Any]], None]
_sink: ContextVar[Sink | None] = ContextVar("nit_progress", default=None)


def active() -> bool:
    return _sink.get() is not None


def emit(event: dict[str, Any]) -> None:
    sink = _sink.get()
    if sink is None:
        return
    try:
        sink(event)
    except Exception:  # noqa: BLE001 — слушатель отвалился: работа агента от этого не ломается
        pass


def stage(text: str) -> None:
    emit({"type": "stage", "text": text})


@contextmanager
def streaming(sink: Sink) -> Iterator[None]:
    token = _sink.set(sink)
    try:
        yield
    finally:
        _sink.reset(token)
