"""Пакет .nitscan: zip с scan.json и кадрами камеры (или один scan.json без кадров).

Формат описан в docs/scan-import.md. Все матрицы — simd_float4x4 из ARKit, 16 чисел по столбцам; метры; ось Y вверх.
Пакет приходит от человека, поэтому читается осторожно: лимиты размера и числа файлов, только ожидаемые имена.
"""
from __future__ import annotations

import io
import json
import re
import zipfile
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError

MAX_PACKAGE_BYTES = 400 * 1024 * 1024
MAX_UNPACKED_BYTES = 600 * 1024 * 1024
MAX_FILES = 400
MAX_FRAMES = 120
FRAME_NAME = re.compile(r"^frames/[A-Za-z0-9_\-]{1,40}\.jpe?g$")
KEEP_NAMES = ("room.usdz", "capturedroom.json")

Mat4 = Annotated[list[float], Field(min_length=16, max_length=16, description="simd_float4x4 по столбцам")]
V3 = Annotated[list[float], Field(min_length=3, max_length=3)]
Confidence = Literal["low", "medium", "high"]


class _M(BaseModel):
    # новые поля из будущих версий приложения не ломают импорт
    model_config = ConfigDict(extra="ignore")


class ScanSurface(_M):
    id: str = Field(min_length=1, max_length=64)
    transform: Mat4
    dimensions: V3
    confidence: Confidence = "medium"
    parent: str | None = None
    isOpen: bool | None = None
    polygon: list[V3] = Field(default_factory=list, description="углы многоугольника в локальных координатах (iOS 17)")


class ScanObject(_M):
    id: str = Field(min_length=1, max_length=64)
    category: str = Field(min_length=1, max_length=40)
    transform: Mat4
    dimensions: V3
    confidence: Confidence = "medium"
    parent: str | None = None


class ScanFrame(_M):
    file: str
    transform: Mat4 = Field(description="камера → мир (ARCamera.transform)")
    intrinsics: Annotated[list[float], Field(min_length=9, max_length=9, description="3×3 по столбцам, в пикселях capturedSize")]
    capturedSize: Annotated[list[int], Field(min_length=2, max_length=2)]
    t: float | None = None


class ScanPackage(_M):
    format: Literal["nitscan"]
    version: Literal[1]
    app: str = ""
    device: str = ""
    system: str = ""
    capturedAt: str | None = None
    walls: list[ScanSurface] = Field(default_factory=list)
    doors: list[ScanSurface] = Field(default_factory=list)
    windows: list[ScanSurface] = Field(default_factory=list)
    openings: list[ScanSurface] = Field(default_factory=list)
    floors: list[ScanSurface] = Field(default_factory=list)
    objects: list[ScanObject] = Field(default_factory=list)
    frames: list[ScanFrame] = Field(default_factory=list, max_length=MAX_FRAMES)


class ScanError(ValueError):
    """Пакет нельзя прочитать. Текст — для человека, по-русски."""


def _parse(text: bytes) -> ScanPackage:
    try:
        data = json.loads(text.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as e:
        raise ScanError("scan.json не читается как JSON") from e
    if not isinstance(data, dict) or data.get("format") != "nitscan":
        raise ScanError("это не скан «Нить.Скан»: в scan.json нет format = nitscan")
    try:
        pkg = ScanPackage.model_validate(data)
    except ValidationError as e:
        first = e.errors()[0]
        where = ".".join(str(x) for x in first["loc"])
        raise ScanError(f"scan.json: {where}: {first['msg']}") from e
    if not pkg.walls:
        raise ScanError("в скане нет ни одной стены: доснимите помещение по периметру")
    return pkg


def read_package(blob: bytes) -> tuple[ScanPackage, dict[str, bytes], dict[str, bytes]]:
    """(скан, кадры по имени файла, прочие файлы для хранения). Принимает zip (.nitscan) или голый scan.json."""
    if len(blob) > MAX_PACKAGE_BYTES:
        raise ScanError("пакет больше 400 МБ")
    if not blob.startswith(b"PK"):
        return _parse(blob), {}, {}
    try:
        zf = zipfile.ZipFile(io.BytesIO(blob))
    except zipfile.BadZipFile as e:
        raise ScanError("пакет повреждён: zip не открывается") from e
    infos = zf.infolist()
    if len(infos) > MAX_FILES:
        raise ScanError(f"в пакете больше {MAX_FILES} файлов")
    if sum(i.file_size for i in infos) > MAX_UNPACKED_BYTES:
        raise ScanError("распакованный пакет больше 600 МБ")
    # приложение кладёт файлы в папку с именем пакета — снимаем общий префикс
    names = [i.filename for i in infos if not i.is_dir()]
    root = ""
    scan_names = [n for n in names if n == "scan.json" or n.endswith("/scan.json")]
    if not scan_names:
        raise ScanError("в пакете нет scan.json")
    root = min(scan_names, key=len)[: -len("scan.json")]
    pkg = _parse(zf.read(root + "scan.json"))
    wanted = {f.file for f in pkg.frames}
    frames: dict[str, bytes] = {}
    extra: dict[str, bytes] = {}
    for n in names:
        if not n.startswith(root):
            continue
        rel = n[len(root):]
        if rel in wanted and FRAME_NAME.match(rel):
            frames[rel] = zf.read(n)
        elif rel in KEEP_NAMES:
            extra[rel] = zf.read(n)
    return pkg, frames, extra
