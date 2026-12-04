"""Страж: проверяет каждый ответ модели до того, как пользователь его увидит.

Каждая проверка — отдельная функция, возвращающая список ошибок по-русски (пустой — всё в порядке).
Ошибки уходят в повторный запрос; после повтора отклонённые находки удаляются, а чистые остаются.

Что проверяется (таблица — docs/architecture.md):
схема · ссылки · дословные цитаты · оговорки · числа и время · статусы · рамки роли · конкуренция версий.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any, Iterable, Literal

from pydantic import BaseModel, ValidationError

from contracts import Case, Draft, Finding, ThreadProposal
from contracts.models import CLAIM_KINDS, DraftClaim, Unresolved, claim_ref_errors
from contracts.timeutil import NeedsClarification, TimeOutOfScene, claim_from_draft, clock_to_t, parse_clock, t_to_clock

Role = Literal["bpa", "chem", "detective", "parser"]

# ---------------------------------------------------------------------------
# Схема
# ---------------------------------------------------------------------------


def check_schema(model: type[BaseModel], data: Any) -> tuple[BaseModel | None, list[str]]:
    """Ответ соответствует модели? Возвращает (объект, ошибки)."""
    try:
        return model.model_validate(data), []
    except ValidationError as e:
        errors = []
        for err in e.errors()[:8]:
            where = ".".join(str(p) for p in err["loc"]) or "ответ"
            errors.append(f"схема: поле {where}: {err['msg']}")
        return None, errors


# ---------------------------------------------------------------------------
# Ссылки
# ---------------------------------------------------------------------------


def case_ids(case: Case) -> set[str]:
    ids = set(case.index())
    ids.update(t.id for t in case.board.threads)
    return ids


def check_refs(case: Case, refs: Iterable[str], where: str = "") -> list[str]:
    """Каждая ссылка — ID, существующий в деле."""
    known = case_ids(case)
    prefix = f"{where}: " if where else ""
    return [f"{prefix}ссылка на несуществующий ID «{r}»" for r in refs if r not in known]


# ---------------------------------------------------------------------------
# Цитаты и оговорки
# ---------------------------------------------------------------------------


def check_quote(source_text: str, quote: str) -> list[str]:
    """Цитата — точная подстрока исходного текста."""
    if not quote.strip():
        return ["цитата пустая"]
    if quote not in source_text:
        return [f"цитата не найдена в тексте показания дословно: «{quote[:60]}»"]
    return []


HEDGES = (
    "около", "примерно", "приблизительно", "кажется", "казалось", "возможно", "наверное", "наверно",
    "вроде", "где-то", "по-моему", "может быть", "то ли", "почти", "как будто",
)
_HEDGE_RE = re.compile(r"(?<!\w)(" + "|".join(re.escape(h) for h in HEDGES) + r")(?!\w)", re.IGNORECASE)


def find_hedges(text: str) -> list[str]:
    """Оговорки в тексте: такие места не превращаются в точные утверждения."""
    return sorted({m.group(1).lower() for m in _HEDGE_RE.finditer(text)})


def _sentence_start(text: str, pos: int) -> int:
    """Начало предложения, в котором стоит позиция pos."""
    return max(text.rfind(ch, 0, pos) for ch in ".!?\n") + 1


def hedges_around_quote(text: str, quote: str) -> list[str]:
    """Оговорки в цитате и перед ней в том же предложении.

    Иначе модель могла бы процитировать «21:10 я зашла», отрезав «Около» от «Около 21:10 я зашла»:
    цитата дословная, а оговорка потеряна.
    """
    found: set[str] = set()
    start = text.find(quote)
    while start != -1:
        found.update(find_hedges(text[_sentence_start(text, start): start + len(quote)]))
        start = text.find(quote, start + 1)
    return sorted(found)


def hedged_clock_values(text: str) -> dict[int, list[str]]:
    """Время (секунды от полуночи), перед которым в том же предложении стоит оговорка: «около 21:10» → {76200: ["около"]}.

    Такое время нельзя переносить в утверждение даже из соседней фразы.
    """
    out: dict[int, list[str]] = {}
    for m in _CLOCK_RE.finditer(text):
        hedges = find_hedges(text[_sentence_start(text, m.start()): m.start()])
        if hedges:
            secs = parse_clock(_norm_clock(*m.groups()))
            out[secs] = sorted(set(out.get(secs, [])) | set(hedges))
    return out


# ---------------------------------------------------------------------------
# Числа и время
# ---------------------------------------------------------------------------

_CLOCK_RE = re.compile(r"(?<![\d:])([01]?\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?(?![\d:])")
_ID_TOKEN_RE = re.compile(r"(?<![\w\-])[A-Za-z_][\w\-]*\d[\w\-]*")  # st01, H2, H1p2, lab-305, T01
_NUM_RE = re.compile(r"(?<!\w)\d+(?:[.,]\d+)?")
TIME_KEYS = {"t", "from", "to", "from_", "tS", "startT", "endT"}


@dataclass(frozen=True)
class Num:
    value: float
    decimals: int
    raw: str


def _norm_clock(h: str, m: str, s: str | None) -> str:
    return f"{int(h):02d}:{m}" + (f":{s}" if s and s != "00" else "")


def scan_text(text: str) -> tuple[list[Num], list[str]]:
    """Числа и время в тексте. Идентификаторы (st01, H2) и время «ЧЧ:ММ» числами не считаются."""
    clocks: list[str] = []

    def take_clock(m: re.Match[str]) -> str:
        clocks.append(_norm_clock(m.group(1), m.group(2), m.group(3)))
        return " "

    rest = _CLOCK_RE.sub(take_clock, text)
    rest = _ID_TOKEN_RE.sub(" ", rest)
    nums = []
    for m in _NUM_RE.finditer(rest):
        raw = m.group(0)
        s = raw.replace(",", ".")
        nums.append(Num(float(s), len(s.split(".")[1]) if "." in s else 0, raw))
    return nums, clocks


@dataclass
class AllowedNumbers:
    """Разрешённый набор: числа и время из входа модели и из результатов алгоритмов."""

    numbers: set[float] = field(default_factory=set)
    clocks: set[str] = field(default_factory=set)

    def update(self, other: "AllowedNumbers") -> None:
        self.numbers |= other.numbers
        self.clocks |= other.clocks


def collect_allowed(obj: Any, case: Case | None = None, into: AllowedNumbers | None = None, _key: str = "") -> AllowedNumbers:
    """Все числа и время из структуры (значения, не ключи), плюс длины списков (количество элементов).

    Целое в поле времени (t, from, to), кратное 60, даёт и «ЧЧ:ММ» через startClock дела.
    """
    out = into if into is not None else AllowedNumbers()
    if obj is None or isinstance(obj, bool):
        return out
    if isinstance(obj, (int, float)):
        out.numbers.add(float(obj))
        if case is not None and isinstance(obj, int) and _key in TIME_KEYS and obj % 60 == 0:
            try:
                out.clocks.add(t_to_clock(case, obj))
            except ValueError:
                pass
    elif isinstance(obj, str):
        nums, clocks = scan_text(obj)
        out.numbers.update(n.value for n in nums)
        out.clocks.update(clocks)
        if case is not None:
            for c in clocks:
                try:
                    out.numbers.add(float(clock_to_t(case, c)))
                except ValueError:
                    pass
    elif isinstance(obj, dict):
        for k, v in obj.items():
            collect_allowed(v, case, out, str(k))
    elif isinstance(obj, (list, tuple, set)):
        out.numbers.add(float(len(obj)))
        for v in obj:
            collect_allowed(v, case, out, _key)
    return out


def number_allowed(value: float, decimals: int, allowed: set[float]) -> bool:
    """Число из текста допустимо, если оно равно разрешённому, его переводу (мм↔м, доля↔проценты)
    или его округлению до 0–2 знаков. Округление до целого — только для значений от 10."""
    x = abs(value)
    tol = 0.5 * 10 ** (-decimals) + 1e-9
    for a in allowed:
        a = abs(a)
        candidates = [a, a / 1000, a * 1000]
        if a <= 1:
            candidates.append(a * 100)
        elif a <= 100:
            candidates.append(a / 100)
        for c in candidates:
            if abs(x - c) < 1e-9:
                return True
            if decimals == 0 and c < 10:
                continue
            if abs(x - c) <= tol:
                return True
    return False


def check_numbers(text: str, allowed: AllowedNumbers, where: str = "") -> list[str]:
    """Все числа и время в тексте есть в разрешённом наборе."""
    prefix = f"{where}: " if where else ""
    nums, clocks = scan_text(text)
    errors = [f"{prefix}время «{c}» не найдено среди материалов и результатов алгоритмов" for c in clocks if c not in allowed.clocks]
    errors += [
        f"{prefix}число «{n.raw}» не найдено среди чисел входа и результатов алгоритмов"
        for n in nums if not number_allowed(n.value, n.decimals, allowed.numbers)
    ]
    return errors


# ---------------------------------------------------------------------------
# Рамки роли
# ---------------------------------------------------------------------------

_GUILT = re.compile(
    r"винов(?:ен|н|ник)|убийц|преступник|нападавш|подозреваем|злоумышленник|совершил[аи]?(?!\w)|намерени|умысл|умышленн|мотив",
    re.IGNORECASE,
)
# Вывод о виновности или умысле: его не делает ни один агент, в том числе детектив, сверяющий версию
_BLAME = re.compile(r"винов(?:ен|н|ник)|убийц|преступник|злоумышленник|умысл|умышленн", re.IGNORECASE)
_CHEM_WORDS = re.compile(r"спектр|гх-?мс|хроматограф|кастле|люминол|дифенгидрамин|масс-?спектр", re.IGNORECASE)
_BLOOD_WORDS = re.compile(r"брызг|соударени|область происхождения|обратн\w+ траектори|капл\w+ крови", re.IGNORECASE)
_CHEM_OVERCLAIM = re.compile(r"это\s+кровь|был\s+яд\b|однозначно\s+доказ|является\s+ядом", re.IGNORECASE)
_ENDINGS = r"(?:а|у|ы|е|ым|ом|ой|ою|ых|ами|ов)?"
# Имя-отчество («Игорь Сергеевич», «Игорю Сергеевичу») или отдельное отчество на -ович/-евич/-овна/-евна:
# в показаниях людей называют так, а в метках дела — по фамилии с инициалами
_PATRONYMIC = re.compile(
    r"(?<!\w)(?:[А-ЯЁ][а-яё]+\s+[А-ЯЁ][а-яё]+(?:ич|ична|инична)|[А-ЯЁ][а-яё]+(?:ович|евич|овна|евна))[а-яё]{0,3}(?!\w)"
)


def person_patterns(case: Case) -> list[re.Pattern[str]]:
    """Шаблоны имён людей дела: ID и фамилия в любом падеже. Слово не с заглавной («неизвестный») — не фамилия."""
    pats = []
    for o in case.objects:
        if o.kind != "person":
            continue
        pats.append(re.compile(rf"(?<!\w){re.escape(o.id)}(?!\w)", re.IGNORECASE))
        first = o.label.split()[0].strip(",.") if o.label.split() else ""
        if first[:1].isupper() and len(first) >= 4:
            base = first[:-1] if first.endswith("а") else first
            pats.append(re.compile(rf"(?<!\w){re.escape(base)}{_ENDINGS}(?!\w)", re.IGNORECASE))
    return pats


def check_role(text: str, case: Case, role: Role, where: str = "") -> list[str]:
    """Химик и эксперт по крови: без имён людей, виновности и намерений, каждый — в своей области."""
    if role not in ("bpa", "chem"):
        return []
    prefix = f"{where}: " if where else ""
    errors = []
    for p in [*person_patterns(case), _PATRONYMIC]:
        m = p.search(text)
        if m:
            errors.append(f"{prefix}вне роли: упомянут человек «{m.group(0)}», эксперт по {'крови' if role == 'bpa' else 'химии'} людей не называет")
            break
    if m := _GUILT.search(text):
        errors.append(f"{prefix}вне роли: слово «{m.group(0)}» — вывод о виновности или намерениях")
    if role == "bpa" and (m := _CHEM_WORDS.search(text)):
        errors.append(f"{prefix}вне роли: эксперт по крови не говорит о химии («{m.group(0)}»)")
    if role == "chem":
        if m := _BLOOD_WORDS.search(text):
            errors.append(f"{prefix}вне роли: химик не говорит о брызгах крови («{m.group(0)}»)")
        if m := _CHEM_OVERCLAIM.search(text):
            errors.append(f"{prefix}категоричная формулировка «{m.group(0)}»: пишите «предварительная проба положительна», «спектр совпадает с…»")
    return errors


def check_blame(text: str, where: str = "") -> list[str]:
    """Детектив сверяет версию с уликами, но не называет виновного и не судит об умысле."""
    m = _BLAME.search(text)
    if not m:
        return []
    prefix = f"{where}: " if where else ""
    return [f"{prefix}слово «{m.group(0)}» — вывод о виновности или умысле: сверка говорит только, согласуется ли версия с уликами"]


# ---------------------------------------------------------------------------
# Статусы
# ---------------------------------------------------------------------------


def fact_ids(case: Case) -> set[str]:
    """ID материалов, на которые можно ссылаться как на факт: источники и проверенные записи."""
    ids = {s.id for s in case.sources}
    for section in ("observations", "measures", "labResults", "stains"):
        ids.update(x.id for x in getattr(case, section) if x.reviewed)
    return ids  # показания (statements) сюда не входят: это слова свидетеля, а не подтверждённый материал


def check_status(finding: Finding, case: Case, computed_ids: set[str]) -> tuple[str, list[str], str | None]:
    """(итоговый статус, ошибки, примечание о понижении).

    computed — только со ссылкой на результат алгоритма; fact — только если все ссылки на материалы дела
    (источники и проверенные записи, не показания); иначе статус понижается до hypothesis.
    Без ссылок допустим только unknown.
    """
    if finding.status == "unknown":
        return "unknown", [], None
    if not finding.citations:
        return finding.status, ["находка без ссылок на материалы: допустим только статус unknown"], None
    if finding.status == "computed" and not (set(finding.citations) & computed_ids):
        return "hypothesis", [], "computed понижен до hypothesis: нет ссылки на результат алгоритма"
    if finding.status == "fact":
        if not set(finding.citations) <= fact_ids(case):
            return "hypothesis", [], "fact понижен до hypothesis: не все ссылки — подтверждённые материалы"
    return finding.status, [], None


# ---------------------------------------------------------------------------
# Конкуренция версий
# ---------------------------------------------------------------------------


def check_competition(categories: list[str | None], prediction_counts: list[int]) -> list[str]:
    """Не меньше трёх версий, хотя бы одна не crime, у каждой не меньше двух предсказаний."""
    errors = []
    if len(categories) < 3:
        errors.append(f"версий {len(categories)}, нужно не меньше трёх")
    if categories and all(c == "crime" for c in categories):
        errors.append("все версии — преступление; нужна хотя бы одна версия категории accident или other (несчастный случай и др.)")
    errors += [f"версия {i + 1}: предсказаний {n}, нужно не меньше двух" for i, n in enumerate(prediction_counts) if n < 2]
    return errors


# ---------------------------------------------------------------------------
# Ответ эксперта (кровь, химия)
# ---------------------------------------------------------------------------


@dataclass
class ExpertGuardResult:
    findings: list[Finding]
    limitations: list[str]
    threads: list[ThreadProposal]
    errors: list[str]
    notes: list[str] = field(default_factory=list)

    @property
    def clean(self) -> bool:
        return not self.errors


def guard_expert(case: Case, data: dict[str, Any], role: Role, allowed: AllowedNumbers, computed_ids: set[str]) -> tuple[ExpertGuardResult | None, list[str]]:
    """Проверить ответ эксперта по каждой находке. Возвращает (результат, ошибки схемы).

    Находки с нарушениями в результат не попадают, но их ошибки перечислены в `errors`: по ним строится повтор.
    """
    from backend.agents.schemas import ExpertModelOutput

    out, schema_errors = check_schema(ExpertModelOutput, data)
    if out is None:
        return None, schema_errors
    assert isinstance(out, ExpertModelOutput)

    errors: list[str] = []
    notes: list[str] = []
    findings: list[Finding] = []
    for i, f in enumerate(out.findings, 1):
        where = f"находка {i}"
        e = check_refs(case, f.citations, where) + check_numbers(f.text, allowed, where) + check_role(f.text, case, role, where)
        status, status_errors, note = check_status(f, case, computed_ids)
        e += [f"{where}: {x}" for x in status_errors]
        if e:
            errors += e
            continue
        if note:
            notes.append(f"{where}: {note}")
        findings.append(Finding(text=f.text, status=status, citations=f.citations))  # type: ignore[arg-type]

    limitations = []
    for i, text in enumerate(out.limitations, 1):
        e = check_numbers(text, allowed, f"ограничение {i}") + check_role(text, case, role, f"ограничение {i}")
        if e:
            errors += e
        else:
            limitations.append(text)

    threads = []
    for i, t in enumerate(out.proposedThreads, 1):
        where = f"нить {i}"
        e = check_refs(case, [t.from_, t.to], where)
        if t.kind == "same_entity":
            e.append(f"{where}: нить same_entity устанавливает только человек")
        if t.note:
            e += check_numbers(t.note, allowed, where) + check_role(t.note, case, role, where)
        if e:
            errors += e
        else:
            threads.append(t)
    return ExpertGuardResult(findings, limitations, threads, errors, notes), []


# ---------------------------------------------------------------------------
# Разбор показаний
# ---------------------------------------------------------------------------

PARSER_KINDS = {"at", "throughout", "sometime", "no_entry"}
_SENTENCE = re.compile(r"[^.!?\n]+[.!?]?")


def uncovered_sentences(text: str, quotes: list[str]) -> list[str]:
    """Предложения показания, которых не касается ни одна цитата: их нельзя молча потерять."""
    out = []
    for m in _SENTENCE.finditer(text):
        s = m.group(0).strip()
        if len(s) < 3:
            continue
        if not any(q and (q in s or s in q) for q in quotes):
            out.append(s)
    return out


@dataclass
class DraftGuardResult:
    draft: Draft
    errors: list[str]   # жёсткие нарушения: повод для повтора
    moved: list[str]    # мягкие: оговорки и пр., ушли в unresolved без повтора


def guard_draft(case: Case, statement_id: str | None, text: str, data: dict[str, Any]) -> tuple[DraftGuardResult | None, list[str]]:
    """Проверить разбор показания. Утверждение попадает в черновик, только если:
    цитата дословна, без оговорок, ссылки на ID существуют, вид разрешён, названные времена есть в тексте
    показания и укладываются в сцену. Остальное — в unresolved (оговорки) или в ошибки (выдумка модели)."""
    from backend.agents.schemas import ParserModelOutput

    out, schema_errors = check_schema(ParserModelOutput, data)
    if out is None:
        return None, schema_errors
    assert isinstance(out, ParserModelOutput)

    errors: list[str] = []
    moved: list[str] = []
    claims: list[DraftClaim] = []
    unresolved: list[Unresolved] = []

    text_clocks = {parse_clock(_norm_clock(*m.groups())) for m in _CLOCK_RE.finditer(text)}
    hedged_clocks = hedged_clock_values(text)

    for i, dc in enumerate(out.claims, 1):
        where = f"утверждение {i}"
        quote_errors = check_quote(text, dc.quote)
        if quote_errors:
            errors += [f"{where}: {e}" for e in quote_errors]
            continue
        hedges = hedges_around_quote(text, dc.quote)
        if hedges:
            reason = f"неточная формулировка («{', '.join(hedges)}»): уточните время или обстоятельства"
            unresolved.append(Unresolved(quote=dc.quote, reason=reason))
            moved.append(f"{where}: {reason}")
            continue
        claim = dc.claim
        if claim.kind not in PARSER_KINDS:
            errors.append(f"{where}: вид «{claim.kind}» не извлекается из показаний (разрешены {', '.join(sorted(PARSER_KINDS))})")
            continue
        ref_errors = claim_ref_errors(case, claim)
        if ref_errors:
            errors += [f"{where}: ссылка на несуществующий ID — {e}" for e in ref_errors]
            unresolved.append(Unresolved(quote=dc.quote, reason="модель сослалась на ID, которого нет в деле"))
            continue
        bad_time = False
        for field_name in ("t", "from_", "to"):
            value = getattr(claim, field_name, None)
            if value is None:
                continue
            try:
                secs = parse_clock(value)
                clock_to_t(case, value)  # TimeOutOfScene, если время вне сцены
            except TimeOutOfScene:
                unresolved.append(Unresolved(quote=dc.quote, reason=f"время {value} вне сцены дела"))
                moved.append(f"{where}: время {value} вне сцены")
                bad_time = True
                break
            except ValueError as e:
                errors.append(f"{where}: {e}")
                bad_time = True
                break
            if secs not in text_clocks:
                errors.append(f"{where}: время «{value}» не названо в показании — модель его придумала")
                bad_time = True
                break
            if secs in hedged_clocks:
                reason = f"время {value} названо с оговоркой («{', '.join(hedged_clocks[secs])}»): уточните интервал"
                unresolved.append(Unresolved(quote=dc.quote, reason=reason))
                moved.append(f"{where}: {reason}")
                bad_time = True
                break
        if bad_time:
            continue
        try:  # порядок from ≤ to проверяем после перевода в секунды
            claim_from_draft(case, claim)
        except NeedsClarification:
            pass
        except (ValidationError, ValueError) as e:
            errors.append(f"{where}: {str(e).splitlines()[0]}")
            continue
        claims.append(dc)

    for i, u in enumerate(out.unresolved, 1):
        q = check_quote(text, u.quote)
        if q:
            errors += [f"невыясненное {i}: {e}" for e in q]
        else:
            unresolved.append(u)

    # Предложения, которых не коснулась ни одна цитата, не пропадают молча
    covered = [c.quote for c in claims] + [u.quote for u in unresolved]
    for s in uncovered_sentences(text, covered):
        unresolved.append(Unresolved(quote=s, reason="модель не разобрала это предложение: проверьте вручную"))

    seen: set[str] = set()
    unique = []
    for u in unresolved:
        if u.quote not in seen:
            seen.add(u.quote)
            unique.append(u)
    return DraftGuardResult(Draft(statementId=statement_id, claims=claims, unresolved=unique), errors, moved), []
