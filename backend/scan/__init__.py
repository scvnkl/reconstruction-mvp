"""Своё дело из скана помещения (задание 21).

Пакет .nitscan пишет приложение «Нить.Скан» на iPad или iPhone с лидаром (ios/NitScan.swiftpm, Apple RoomPlan).
Сервер раскладывает его так: package.py — чтение и проверка пакета, roomplan.py — комната в координатах дела,
colors.py — цвета мебели по кадрам камеры, categories.py — категория сканера → модель и подпись.
Размеры, положение и цвета считает код. Языковая модель здесь не участвует.
"""
from backend.scan.package import ScanError, ScanPackage, read_package
from backend.scan.roomplan import ImportReport, build_case

__all__ = ["ImportReport", "ScanError", "ScanPackage", "build_case", "read_package"]
