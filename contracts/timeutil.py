"""Перевод часов дела в секунды и обратно. Это делает сервер, а не языковая модель."""
from __future__ import annotations

from pydantic import TypeAdapter

from contracts.models import Case, Claim, ClaimDraft

DAY = 24 * 3600


class TimeOutOfScene(ValueError):
    """Время не попадает в сцену дела."""


class NeedsClarification(ValueError):
    """В черновике не задано время: интерфейс просит пользователя уточнить."""

    def __init__(self, fields: list[str]):
        super().__init__("нужно уточнить: " + ", ".join(fields))
        self.fields = fields


def parse_clock(clock: str) -> int:
    """«19:40» или «19:40:15» → секунды от полуночи."""
    parts = clock.strip().split(":")
    if len(parts) not in (2, 3) or not all(p.isdigit() for p in parts):
        raise ValueError(f"время должно быть в виде ЧЧ:ММ или ЧЧ:ММ:СС, а не {clock!r}")
    h, m = int(parts[0]), int(parts[1])
    s = int(parts[2]) if len(parts) == 3 else 0
    if not (0 <= h < 24 and 0 <= m < 60 and 0 <= s < 60):
        raise ValueError(f"неверное время {clock!r}")
    return h * 3600 + m * 60 + s


def clock_to_t(case: Case, clock: str) -> int:
    """Часы дела → секунды от startClock. Сцена может переходить через полночь.

    >>> clock_to_t(lab305, "19:40")   # startClock 18:00:00
    6000
    """
    t = (parse_clock(clock) - parse_clock(case.startClock)) % DAY
    if case.durationS is not None and t > case.durationS:
        raise TimeOutOfScene(
            f"{clock} вне сцены дела: сцена идёт с {case.startClock} {case.durationS // 60} мин"
        )
    return t


def t_to_clock(case: Case, t: int, seconds: bool | None = None) -> str:
    """Секунды от startClock → «ЧЧ:ММ» (или «ЧЧ:ММ:СС», если секунды не нулевые либо seconds=True)."""
    if t < 0 or (case.durationS is not None and t > case.durationS):
        raise TimeOutOfScene(f"t = {t} с вне сцены дела (0…{case.durationS})")
    total = (parse_clock(case.startClock) + t) % DAY
    h, rem = divmod(total, 3600)
    m, s = divmod(rem, 60)
    if seconds or (seconds is None and s):
        return f"{h:02d}:{m:02d}:{s:02d}"
    return f"{h:02d}:{m:02d}"


_claim = TypeAdapter(Claim)
_TIME_FIELDS = {"at": ("t",), "throughout": ("from", "to"), "sometime": ("from", "to"), "no_entry": ("from", "to")}


def claim_from_draft(case: Case, draft: ClaimDraft) -> Claim:
    """Черновик утверждения → утверждение с секундами.

    NeedsClarification — если какое-то время не названо; TimeOutOfScene — если время вне сцены;
    pydantic.ValidationError — если после перевода from > to.
    """
    data = draft.model_dump(by_alias=True)
    fields = _TIME_FIELDS.get(data["kind"], ())
    missing = [f for f in fields if data.get(f) is None]
    if missing:
        raise NeedsClarification(missing)
    for f in fields:
        data[f] = clock_to_t(case, data[f])
    return _claim.validate_python(data)
