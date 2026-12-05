"""Региональные стандарты оформления: как обозначают улики на месте и как устроен отчёт (задание 23).

Один переключатель в интерфейсе выбирает регион: ru — Россия, us — США, eu — Европейский союз, cn — Китай.
От него зависят вид меток улик в сцене и на плане, единицы длины, формат даты и форма отчёта.
Числа везде считает код, текст отчёта — на русском, названия форм и граф — ещё и на языке оригинала.
Источники — в docs/regional-standards.md.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime
from typing import Callable

from contracts.models import Region


def _ru_num(x: float, digits: int = 2) -> str:
    return f"{x:.{digits}f}".replace(".", ",")


def metres(mm: float) -> str:
    return f"{_ru_num(mm / 1000)} м"


def feet(mm: float) -> str:
    """Футы и дюймы, как в американских протоколах: 4′ 1″ (1,25 м)."""
    inches = round(abs(mm) / 25.4)
    ft, inch = divmod(inches, 12)
    sign = "−" if mm < 0 else ""
    return f"{sign}{ft}′ {inch}″ ({metres(mm)})"


@dataclass(frozen=True)
class Standard:
    code: Region
    name: str
    title: str
    original: str
    basis: str
    disclaimer: str
    date: Callable[[datetime], str]
    time: Callable[[datetime], str]
    length: Callable[[float], str]
    tent: str
    sticker: str
    evidence_title: str
    evidence_cols: list[str]
    annexes_title: str
    signatures_title: str
    signatures: list[str]
    notes: list[str] = field(default_factory=list)


STANDARDS: dict[str, Standard] = {
    "ru": Standard(
        code="ru", name="Россия",
        title="Протокол осмотра места происшествия: приложение специалиста",
        original="форма по ст. 166, 180 УПК РФ",
        basis="Структура — как у протокола осмотра: вводная часть, описательная («Осмотром установлено»), заключительная; "
              "приложения — схема и фототаблица (ст. 164, 166, 176, 177, 180 УПК РФ).",
        disclaimer="Учебная форма. Не является процессуальным документом: протокол составляет и подписывает следователь "
                   "(дознаватель), специалист лишь помогает ему (ст. 58, 168 УПК РФ).",
        date=lambda d: d.strftime("%d.%m.%Y"), time=lambda d: d.strftime("%H:%M"), length=metres,
        tent="треугольная табличка с номером", sticker="наклейка-указатель с номером и стрелкой",
        evidence_title="Перечень следов и предметов по номерам табличек",
        evidence_cols=["№ таблички", "Что обнаружено", "Где: от угла плана вправо, вниз; высота", "На чём", "Обозначение",
                       "Материалы (фототаблица)"],
        annexes_title="Приложения: схема и фототаблица",
        signatures_title="Заключительная часть",
        signatures=["Специалист: ____________ / ____________ /", "Следователь (дознаватель): ____________ / ____________ /",
                    "Участвующие лица: ____________ / ____________ /"],
        notes=["Номера табличек совпадают со схемой («План») и с подписями к снимкам.",
               "На обзорных снимках предметы обозначают стрелками с номерами, на узловых и детальных — табличками с масштабом."],
    ),
    "us": Standard(
        code="us", name="США",
        title="Отчёт об осмотре места преступления",
        original="Crime Scene Report",
        basis="Структура — по руководству NIJ «Crime Scene Investigation: A Guide for Law Enforcement» (2013) и OSAC "
              "2023-N-0002 «Standard Scene Documentation Procedures»: заметки, снимки, эскиз, журнал улик (Evidence Log) "
              "и цепочка хранения (Chain of Custody).",
        disclaimer="Учебная форма: показывает, как оформляют по американской практике. Юридической силы не имеет.",
        date=lambda d: d.strftime("%m/%d/%Y"), time=lambda d: d.strftime("%I:%M %p").lstrip("0"), length=feet,
        tent="складной маркер-домик (tent marker)", sticker="самоклеящийся маркер (adhesive marker)",
        evidence_title="Журнал улик (Evidence Log)",
        evidence_cols=["Item #", "Описание (Description)", "Где: от угла, футы и дюймы (м); высота", "Поверхность",
                       "Маркер", "Материалы"],
        annexes_title="Цепочка хранения (Chain of Custody)",
        signatures_title="Подписи (Report prepared / reviewed by)",
        signatures=["Prepared by: ____________ Badge/ID: ______ Date: ______",
                    "Reviewed by: ____________ Badge/ID: ______ Date: ______"],
        notes=["Расстояния — в футах и дюймах, в скобках — метры: так меряют на месте в США.",
               "Дата — месяц/день/год."],
    ),
    "eu": Standard(
        code="eu", name="Европейский союз",
        title="Отчёт об осмотре места происшествия",
        original="Scene of Crime Report (ENFSI BPM-SOC-01)",
        basis="Структура — по ENFSI Best Practice Manual for Scene of Crime Examination (BPM-SOC-01, 2021) на основе "
              "ISO/IEC 17020 и ILAC-G19: задание, стратегия, осмотр, толкование, выводы; журнал осмотра и "
              "прослеживаемость каждого объекта.",
        disclaimer="Учебная форма: показывает структуру по ENFSI. Не заменяет отчёт аккредитованного органа инспекции.",
        date=lambda d: d.strftime("%Y-%m-%d"), time=lambda d: d.strftime("%H:%M"), length=metres,
        tent="маркер-домик с номером", sticker="самоклеящийся маркер с номером и масштабом",
        evidence_title="Перечень объектов (Exhibit list)",
        evidence_cols=["Объект (Exhibit)", "Описание", "Положение: от угла плана, м; высота", "Поверхность", "Маркер",
                       "Материалы и SHA-256"],
        annexes_title="Прослеживаемость и качество (ISO/IEC 17020)",
        signatures_title="Утверждение отчёта (Authorisation)",
        signatures=["Эксперт (Examiner): ____________ Дата: ______", "Проверил (Technical review): ____________ Дата: ______"],
        notes=["Дата и время — ISO 8601. Каждый материал прослеживается по SHA-256.",
               "В Германии для существенных находок используют таблички-номера (Spurentafeln), BKA ATOS."],
    ),
    "cn": Standard(
        code="cn", name="Китай",
        title="Протокол осмотра места происшествия",
        original="现场勘验笔录",
        basis="Структура — по единой форме органов общественной безопасности «公安机关刑事案件现场勘验笔录» "
              "(Правила осмотра места происшествия по уголовным делам МОБ КНР): сведения об осмотре, описание места, "
              "изъятые следы и вещественные доказательства, схема и фото, подписи осматривавших и понятых.",
        disclaimer="Учебная форма: показывает структуру китайского протокола. Юридической силы не имеет.",
        date=lambda d: f"{d.year}年{d.month:02d}月{d.day:02d}日", time=lambda d: d.strftime("%H:%M"), length=metres,
        tent="табличка «人» с номером и угловой шкалой (物证标牌)", sticker="наклейка с номером (物证标签)",
        evidence_title="Перечень изъятых следов и вещественных доказательств (提取痕迹、物证登记)",
        evidence_cols=["编号 №", "名称 Название", "位置 Место: от угла плана, м; высота", "На чём", "标牌 Табличка",
                       "Материалы"],
        annexes_title="Схема и фотографии (现场图、照片)",
        signatures_title="Подписи (勘验人员 / 见证人)",
        signatures=["勘验人员 Осматривавшие: ____________", "见证人 Понятые: ____________", "记录人 Записал: ____________"],
        notes=["Таблички — жёлтые, «домиком», с номерами 1–30 и прямой или угловой масштабной шкалой."],
    ),
}

SUPPORT_RU = {"floor": "пол", "surface": "верх мебели", "wall": "стена", "side": "бок мебели", "air": "над полом"}


def standard(code: str | None) -> Standard:
    return STANDARDS.get(code or "ru", STANDARDS["ru"])
