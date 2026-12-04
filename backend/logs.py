"""Журнал сервера для отладки: var/logs/nit.log, одна JSON-строка на событие.

Что пишется:
- каждый запрос к /api: метод, путь, код ответа, время (уровень INFO; 4xx — WARNING; 5xx — ERROR);
- необработанная ошибка сервера: полный стек и код ошибки (errorId). Тот же код получает интерфейс в ответе 500,
  поэтому по сообщению на экране ошибку легко найти в журнале;
- отказ модели (сеть, ключ, баланс, тайм-аут): роль, модель, причина — без ключа;
- ошибки интерфейса (POST /api/logs/client): необработанное исключение, упавшая панель, отказ запроса.

Ключи API в журнал не попадают: фильтр закрывает и значения ключей из настроек, и всё, что похоже на ключ.
Файл ротируется: 1 МБ, хранятся 5 старых. Читать удобно так: python tools/logs.py --errors
"""
from __future__ import annotations

import json
import logging
import re
import secrets
from datetime import datetime, timezone
from logging.handlers import RotatingFileHandler
from pathlib import Path
from typing import Any, Iterable

LOGGER = "nit"
LOG_FILE = "nit.log"
MAX_BYTES = 1_000_000
BACKUPS = 5

# Похоже на ключ: sk-…, Bearer …, key=…/token=…/password=… (значение закрывается целиком).
SECRET_RE = re.compile(
    r"(sk-[A-Za-z0-9_\-]{8,}|Bearer\s+[A-Za-z0-9._\-]{8,}|(?:api[_-]?key|token|password|secret)\s*[=:]\s*[^\s,;\"']+)",
    re.IGNORECASE,
)
MASK = "[скрыто]"
# Поля записи, которые задаёт сам журнал: extra=… их не переписывает.
_OWN = {"time", "level", "source", "event", "msg"}


def log_path(var_dir: Path) -> Path:
    return Path(var_dir) / "logs" / LOG_FILE


def new_error_id() -> str:
    """Короткий код ошибки: его видит пользователь, по нему ищут запись в журнале."""
    return secrets.token_hex(4)


def redact(text: str, known: Iterable[str] = ()) -> str:
    for value in known:
        if value and len(value) >= 6:
            text = text.replace(value, MASK)
    return SECRET_RE.sub(MASK, text)


class _Redact(logging.Filter):
    def __init__(self, known: Iterable[str]):
        super().__init__()
        self.known = [k for k in known if k]

    def filter(self, record: logging.LogRecord) -> bool:
        record.msg = redact(record.getMessage(), self.known)
        record.args = None
        for k, v in list(vars(record).items()):
            if k.startswith("f_") and isinstance(v, str):
                setattr(record, k, redact(v, self.known))
        if record.exc_info and not record.exc_text:
            record.exc_text = logging.Formatter().formatException(record.exc_info)
        if record.exc_text:
            record.exc_text = redact(record.exc_text, self.known)
            record.exc_info = None
        return True


class _Json(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        out: dict[str, Any] = {
            "time": datetime.fromtimestamp(record.created, timezone.utc).isoformat(timespec="milliseconds"),
            "level": record.levelname,
            "source": getattr(record, "f_source", "server"),
            "event": getattr(record, "f_event", record.name),
            "msg": record.getMessage(),
        }
        for k, v in vars(record).items():
            if k.startswith("f_") and k[2:] not in _OWN and v is not None:
                out[k[2:]] = v
        if record.exc_text:
            out["trace"] = record.exc_text
        return json.dumps(out, ensure_ascii=False, default=str)


def setup_logging(var_dir: Path, secrets_to_hide: Iterable[str] = ()) -> logging.Logger:
    """Журнал в var/logs/nit.log. Повторный вызов с тем же каталогом не плодит обработчики."""
    log = logging.getLogger(LOGGER)
    log.setLevel(logging.INFO)
    log.propagate = False
    path = log_path(var_dir)
    path.parent.mkdir(parents=True, exist_ok=True)
    for h in list(log.handlers):
        log.removeHandler(h)
        h.close()
    hide = list(secrets_to_hide)
    file = RotatingFileHandler(path, maxBytes=MAX_BYTES, backupCount=BACKUPS, encoding="utf-8")
    file.addFilter(_Redact(hide))
    file.setFormatter(_Json())
    console = logging.StreamHandler()
    console.setLevel(logging.WARNING)
    console.addFilter(_Redact(hide))
    console.setFormatter(logging.Formatter("[нить] %(levelname)s %(message)s"))
    log.addHandler(file)
    log.addHandler(console)
    return log


def logger() -> logging.Logger:
    return logging.getLogger(LOGGER)


def event(level: int, name: str, msg: str, *, source: str = "server", exc: bool = False, **fields: Any) -> None:
    """Записать событие: name — короткое имя («request», «llm_error», «web_error»), поля — что угодно без секретов."""
    extra = {"f_event": name, "f_source": source, **{f"f_{k}": v for k, v in fields.items()}}
    logger().log(level, msg, extra=extra, exc_info=exc)


def read_log(var_dir: Path, limit: int = 100, level: str | None = None, source: str | None = None,
             error_id: str | None = None) -> list[dict[str, Any]]:
    """Последние записи журнала (с учётом старых файлов ротации), новые в конце."""
    order = {"DEBUG": 10, "INFO": 20, "WARNING": 30, "ERROR": 40, "CRITICAL": 50}
    floor = order.get((level or "").upper(), 0)
    base = log_path(var_dir)
    files = [base.with_name(f"{LOG_FILE}.{i}") for i in range(BACKUPS, 0, -1)] + [base]
    rows: list[dict[str, Any]] = []
    for f in files:
        if not f.is_file():
            continue
        for line in f.read_text(encoding="utf-8").splitlines():
            try:
                r = json.loads(line)
            except ValueError:
                continue
            if order.get(r.get("level", ""), 0) < floor:
                continue
            if source and r.get("source") != source:
                continue
            if error_id and r.get("errorId") != error_id:
                continue
            rows.append(r)
    return rows[-limit:] if limit else rows
