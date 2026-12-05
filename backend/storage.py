"""Хранение: дела из cases/*/case.json, состояние пользователя в var/<caseId>/state.json, журнал действий.

Свои дела (задание 21) лежат в var/cases/<id>/: case.json, скан в scan/, загруженные материалы в media/uploads/
(задание 22). Показательные дела из cases/ только читаются: сервис их не меняет и не удаляет. ID своего дела не совпадает с показательным.

Каталог truth/ не читается никогда: ни как дело, ни как медиа. Запись состояния атомарная:
временный файл в том же каталоге, fsync и os.replace.
"""
from __future__ import annotations

import json
import os
import re
import shutil
import tempfile
import threading
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterator

from backend.auto_threads import auto_threads
from contracts import Case, CaseState, CaseSummary, CaseView, Thread, load_case
from contracts.io import CASE_FILE

CASE_ID = re.compile(r"^[A-Za-z0-9_\-]{1,64}$")
MEDIA_DIRS = ("media", "spectra")
STATE_FILE = "state.json"
OWN_DIR = "cases"  # var/cases/<id> — свои дела; ID «cases» поэтому занят
EVENTS_FILE = "events.jsonl"


class NotFound(LookupError):
    """Дела, файла или записи нет — или к ним нельзя обращаться (truth/, ../)."""


class ReadOnly(PermissionError):
    """Показательное дело: сервис его не меняет."""


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def atomic_write_text(path: Path, text: str) -> None:
    """Записать файл целиком или не записать вовсе: читатель никогда не увидит половину."""
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=f".{path.name}.", suffix=".tmp", dir=path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(text)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, path)
    except BaseException:
        Path(tmp).unlink(missing_ok=True)
        raise


class Storage:
    def __init__(self, cases_dir: Path, var_dir: Path):
        self.cases_dir = Path(cases_dir)
        self.var_dir = Path(var_dir)
        self._locks: dict[str, threading.RLock] = {}
        self._guard = threading.Lock()
        self._cases: dict[str, tuple[float, Case]] = {}

    # --- дела ----------------------------------------------------------------

    @property
    def own_dir(self) -> Path:
        return self.var_dir / OWN_DIR

    def case_dir(self, case_id: str) -> Path:
        if not CASE_ID.match(case_id) or case_id in ("truth", OWN_DIR):
            raise NotFound("дело не найдено")
        for root in (self.cases_dir, self.own_dir):
            path = root / case_id
            if (path / CASE_FILE).is_file():
                return path
        raise NotFound("дело не найдено")

    def is_own(self, case_id: str) -> bool:
        """Своё дело: создано в сервисе, лежит в var/cases. Показательное с тем же ID побеждает."""
        return self.case_dir(case_id).parent == self.own_dir

    def case_ids(self) -> list[str]:
        ids = {p.parent.name for p in self.cases_dir.glob(f"*/{CASE_FILE}") if CASE_ID.match(p.parent.name)}
        ids |= {p.parent.name for p in self.own_dir.glob(f"*/{CASE_FILE}")
                if CASE_ID.match(p.parent.name) and p.parent.name not in (OWN_DIR, "truth")}
        return sorted(ids)

    def create_own(self, case: Case, files: dict[str, bytes] | None = None) -> None:
        """Записать своё дело и его файлы (пути внутри папки дела, например scan/frames/0001.jpg)."""
        if case.id in (OWN_DIR, "truth") or (self.cases_dir / case.id / CASE_FILE).exists():
            raise ReadOnly("такой ID занят показательным делом")
        root = self.own_dir / case.id
        if (root / CASE_FILE).exists():
            raise FileExistsError(f"дело {case.id} уже есть")
        for rel, blob in (files or {}).items():
            parts = Path(rel).parts
            if not parts or ".." in parts or Path(rel).is_absolute():
                raise ValueError(f"недопустимый путь {rel!r}")
            path = root / rel
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(blob)
        text = case.model_dump_json(by_alias=True, exclude_none=True, indent=2)
        atomic_write_text(root / CASE_FILE, text + "\n")

    def delete_own(self, case_id: str) -> None:
        """Удалить своё дело вместе с состоянием и журналом. Показательное — ReadOnly."""
        if not self.is_own(case_id):
            raise ReadOnly("показательное дело не удаляется")
        with self.lock(case_id):
            shutil.rmtree(self.own_dir / case_id)
            state = self.var_dir / case_id
            if state.is_dir() and state != self.own_dir:
                shutil.rmtree(state)
        self._cases.pop(case_id, None)

    @contextmanager
    def edit_own(self, case_id: str) -> Iterator[dict[str, Any]]:
        """Своё дело как словарь case.json: изменить → проверить моделью Case → атомарно записать под замком дела.
        Показательное — ReadOnly. Исключение внутри блока или ошибка проверки — файл не меняется."""
        if not self.is_own(case_id):
            raise ReadOnly("показательное дело не меняется")
        with self.lock(case_id):
            path = self.own_dir / case_id / CASE_FILE
            raw = json.loads(path.read_text(encoding="utf-8"))
            yield raw
            Case.model_validate(raw)
            atomic_write_text(path, json.dumps(raw, ensure_ascii=False, indent=2) + "\n")
            self._cases.pop(case_id, None)

    def own_media_dir(self, case_id: str, sub: str) -> Path:
        """Каталог media/<sub> своего дела для записи (создаётся). Показательное — ReadOnly."""
        if not self.is_own(case_id) or not CASE_ID.match(sub):
            raise ReadOnly("показательное дело не меняется")
        path = self.own_dir / case_id / "media" / sub
        path.mkdir(parents=True, exist_ok=True)
        return path

    def load_case(self, case_id: str) -> Case:
        """Дело с кэшем по времени изменения файла: правка case.json видна без перезапуска."""
        path = self.case_dir(case_id) / CASE_FILE
        mtime = path.stat().st_mtime
        cached = self._cases.get(case_id)
        if cached and cached[0] == mtime:
            return cached[1]
        case = load_case(path)
        self._cases[case_id] = (mtime, case)
        return case

    def summaries(self) -> list[CaseSummary]:
        out = []
        for cid in self.case_ids():
            case = self.load_case(cid)
            out.append(CaseSummary(id=case.id, title=case.title, schemaVersion=case.schemaVersion, own=self.is_own(cid)))
        return out

    # --- состояние -------------------------------------------------------------

    def _state_path(self, case_id: str) -> Path:
        self.case_dir(case_id)  # проверка ID
        return self.var_dir / case_id / STATE_FILE

    def lock(self, case_id: str) -> threading.RLock:
        with self._guard:
            return self._locks.setdefault(case_id, threading.RLock())

    def load_state(self, case_id: str) -> CaseState:
        path = self._state_path(case_id)
        if not path.is_file():
            return CaseState()
        return CaseState.model_validate_json(path.read_text(encoding="utf-8"))

    def save_state(self, case_id: str, state: CaseState) -> None:
        text = state.model_dump_json(by_alias=True, indent=2)
        atomic_write_text(self._state_path(case_id), text + "\n")

    @contextmanager
    def edit_state(self, case_id: str) -> Iterator[CaseState]:
        """Прочитать → изменить → атомарно записать под замком дела. При исключении ничего не пишется."""
        with self.lock(case_id):
            state = self.load_state(case_id)
            yield state
            # повторная валидация: изменения через присваивание полей pydantic не проверяет
            self.save_state(case_id, CaseState.model_validate(state.model_dump(by_alias=True)))

    # --- нити --------------------------------------------------------------------

    def threads(self, case: Case, state: CaseState) -> list[Thread]:
        """Все нити поверх дела: board.threads и автонити, затем состояние (по ID побеждает состояние)."""
        by_id: dict[str, Thread] = {t.id: t for t in case.board.threads}
        for t in auto_threads(case):
            by_id.setdefault(t.id, t)
        by_id.update({t.id: t for t in state.threads})
        return list(by_id.values())

    def view(self, case_id: str) -> CaseView:
        """CaseView: дело как есть и состояние, где threads — все нити, кроме board.threads без изменений."""
        case = self.load_case(case_id)
        state = self.load_state(case_id)
        board = {t.id: t for t in case.board.threads}
        merged = [t for t in self.threads(case, state) if board.get(t.id) is not t]
        return CaseView(case=case, state=state.model_copy(update={"threads": merged}))

    def state_with_threads(self, case_id: str) -> tuple[Case, CaseState]:
        """Для агентов: состояние, в котором есть и автонити (context.confirmed_threads их учтёт)."""
        view = self.view(case_id)
        return view.case, view.state

    # --- медиа ---------------------------------------------------------------------

    def media_path(self, case_id: str, rel: str) -> Path:
        """Файл внутри cases/<id>/media или cases/<id>/spectra. Всё остальное, включая truth/ и ../, — NotFound."""
        root = self.case_dir(case_id).resolve()
        parts = [p for p in rel.replace("\\", "/").split("/") if p not in ("", ".")]
        if not parts or ".." in parts or "truth" in parts:
            raise NotFound("файл не найден")
        if parts[0] not in MEDIA_DIRS:
            parts = ["media", *parts]  # путь без префикса считается путём внутри media/
        candidate = (root / Path(*parts)).resolve()
        allowed = [(root / d).resolve() for d in MEDIA_DIRS]
        if not any(candidate.is_relative_to(a) for a in allowed) or not candidate.is_file():
            raise NotFound("файл не найден")
        return candidate

    # --- журнал действий -------------------------------------------------------------

    def log_event(self, case_id: str, action: str, **data: Any) -> dict[str, Any]:
        event = {"ts": now_iso(), "action": action, **data}
        path = self.var_dir / case_id / EVENTS_FILE
        path.parent.mkdir(parents=True, exist_ok=True)
        with self.lock(case_id), path.open("a", encoding="utf-8") as f:
            f.write(json.dumps(event, ensure_ascii=False) + "\n")
        return event

    def read_events(self, case_id: str) -> list[dict[str, Any]]:
        path = self.var_dir / case_id / EVENTS_FILE
        if not path.is_file():
            return []
        out = []
        for line in path.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if line:
                try:
                    out.append(json.loads(line))
                except ValueError:
                    continue  # оборванная последняя строка после сбоя не ломает журнал
        return out

