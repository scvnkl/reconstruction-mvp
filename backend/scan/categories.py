"""Категория RoomPlan → модель мебели и подпись. Таблица, а не модель: одинаковый скан — одинаковый результат.

RoomPlan различает 16 категорий (CapturedRoom.Object.Category). Неизвестная категория (новая версия iOS)
становится ящиком с подписью из её имени — импорт не падает.
"""
from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class Kind:
    model: str | None
    label: str


def kind_of(category: str, size_mm: tuple[float, float, float]) -> Kind:
    """size_mm — ширина, высота, глубина ящика."""
    w, h, d = size_mm
    c = category.strip()
    if c == "table":
        return Kind("table", "журнальный столик" if h < 550 else "стол")
    if c == "chair":
        return Kind("chair", "стул")
    if c == "storage":
        # шкаф, тумба или стеллаж — по высоте; что именно, человек поправит
        return Kind("cabinet", "шкаф" if h >= 1300 else "тумба")
    if c == "sofa":
        return Kind("sofa", "диван")
    if c == "bed":
        return Kind("bed", "кровать")
    if c == "sink":
        return Kind("sink", "раковина")
    if c == "toilet":
        return Kind("toilet", "унитаз")
    if c == "bathtub":
        return Kind("bathtub", "ванна")
    if c == "television":
        return Kind("tv", "телевизор")
    if c == "refrigerator":
        return Kind("appliance", "холодильник")
    if c == "oven":
        return Kind("appliance", "духовой шкаф")
    if c == "stove":
        return Kind("appliance", "плита")
    if c == "dishwasher":
        return Kind("appliance", "посудомоечная машина")
    if c == "washerDryer":
        return Kind("appliance", "стиральная машина")
    if c == "fireplace":
        return Kind(None, "камин")
    if c == "stairs":
        return Kind("step", "лестница")
    return Kind(None, c)
