"""Материалы и метки своего дела (задание 22): тип файла, дата съёмки, точка на плане, ссылки.

Всё считает код: тип — по расширению и первым байтам файла, дата съёмки — из EXIF (JPEG)
или из заголовка mvhd (MP4/MOV), принадлежность точки комнате — по контуру пола.
Модель здесь не участвует. Внешних библиотек нет: только стандартная библиотека.
"""
from __future__ import annotations

import re
import struct
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, BinaryIO

from contracts import Case
from contracts.models import ID_SECTIONS

MAX_UPLOAD_BYTES = 500 * 1024 * 1024  # видео с телефона за несколько минут
UPLOAD_DIR = "uploads"  # media/uploads/<sha256[:16]>.<ext>


@dataclass(frozen=True)
class Kind:
    type: str  # SourceType
    what: str  # «фото», «видео», … — для сообщений об ошибке


PHOTO, VIDEO, DOC, AUDIO = Kind("photo", "фото"), Kind("video", "видео"), Kind("document", "документ"), Kind("other", "аудиозапись")
TABLE = Kind("document", "таблица")
TEXT = Kind("document", "текст")

ISO_BOXES = (b"ftyp", b"moov", b"wide", b"mdat", b"free", b"skip", b"pnot")


def _iso(head: bytes) -> bool:
    return head[4:8] in ISO_BOXES


def _text(head: bytes) -> bool:
    return b"\x00" not in head


# расширение → (вид материала, проверка первых байтов)
KINDS: dict[str, tuple[Kind, Any]] = {
    "jpg": (PHOTO, lambda h: h.startswith(b"\xff\xd8\xff")),
    "jpeg": (PHOTO, lambda h: h.startswith(b"\xff\xd8\xff")),
    "png": (PHOTO, lambda h: h.startswith(b"\x89PNG\r\n\x1a\n")),
    "gif": (PHOTO, lambda h: h.startswith(b"GIF8")),
    "webp": (PHOTO, lambda h: h[:4] == b"RIFF" and h[8:12] == b"WEBP"),
    "heic": (PHOTO, _iso),
    "heif": (PHOTO, _iso),
    "mp4": (VIDEO, _iso),
    "m4v": (VIDEO, _iso),
    "mov": (VIDEO, _iso),
    "webm": (VIDEO, lambda h: h.startswith(b"\x1a\x45\xdf\xa3")),
    "pdf": (DOC, lambda h: h.startswith(b"%PDF")),
    "docx": (DOC, lambda h: h.startswith(b"PK\x03\x04")),
    "odt": (DOC, lambda h: h.startswith(b"PK\x03\x04")),
    "doc": (DOC, lambda h: h.startswith(b"\xd0\xcf\x11\xe0")),
    "rtf": (DOC, lambda h: h.startswith(b"{\\rtf")),
    "txt": (TEXT, _text),
    "md": (TEXT, _text),
    "csv": (TABLE, _text),
    "xlsx": (TABLE, lambda h: h.startswith(b"PK\x03\x04")),
    "xls": (TABLE, lambda h: h.startswith(b"\xd0\xcf\x11\xe0")),
    "m4a": (AUDIO, _iso),
    "mp3": (AUDIO, lambda h: h.startswith(b"ID3") or (len(h) > 1 and h[0] == 0xFF and h[1] & 0xE0 == 0xE0)),
    "wav": (AUDIO, lambda h: h[:4] == b"RIFF" and h[8:12] == b"WAVE"),
    "ogg": (AUDIO, lambda h: h.startswith(b"OggS")),
}

ALLOWED_HINT = "фото (JPG, PNG, HEIC, WebP, GIF), видео (MP4, MOV, WebM), документы (PDF, DOCX, DOC, ODT, RTF, TXT, MD), таблицы (CSV, XLSX, XLS), аудио (M4A, MP3, WAV, OGG)"


class MaterialError(ValueError):
    """Файл или метка не подходят; текст — для человека, по-русски."""


def extension(name: str) -> str:
    return Path(name).suffix.lower().lstrip(".")


def kind_of(name: str, head: bytes) -> Kind:
    """Вид материала по расширению; первые байты должны ему соответствовать (переименованный файл не пройдёт)."""
    ext = extension(name)
    if ext not in KINDS:
        raise MaterialError(f"файл «{name}» не принимается. Можно загрузить: {ALLOWED_HINT}")
    kind, looks_right = KINDS[ext]
    if not head or not looks_right(head):
        raise MaterialError(f"файл «{name}» не похож на {kind.what} .{ext}: содержимое не совпадает с расширением")
    return kind


def clean_name(name: str) -> str:
    """Имя файла без пути и управляющих символов, не длиннее 200 знаков."""
    base = re.split(r"[\\/]", name)[-1]
    base = re.sub(r"[\x00-\x1f\x7f]", "", base).strip()
    if len(base) > 200:
        stem, dot, ext = base.rpartition(".")
        base = (stem[: 199 - len(ext)] + dot + ext) if dot and len(ext) <= 10 else base[:200]
    return base or "файл"


def label_from_name(name: str) -> str:
    """Подпись по умолчанию: имя без расширения, «_» и «-» — пробелы."""
    stem = Path(name).stem if "." in name else name
    label = " ".join(re.sub(r"[_]+", " ", stem).split())
    return label[:200] or "материал"


# --- дата съёмки ------------------------------------------------------------------------------------------


def captured_at(kind: Kind, ext: str, f: BinaryIO) -> str | None:
    """Когда снято: EXIF DateTimeOriginal у JPEG, mvhd у MP4/MOV. Ничего не нашли — None, без догадок."""
    try:
        if ext in ("jpg", "jpeg"):
            f.seek(0)
            return exif_datetime(f.read(256 * 1024))
        if ext in ("mp4", "m4v", "mov"):
            return mvhd_datetime(f)
    except (struct.error, ValueError, OSError):
        return None
    return None


EXIF_DT = re.compile(r"^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})$")
OFFSET = re.compile(r"^[+-]\d{2}:\d{2}$")


def exif_datetime(blob: bytes) -> str | None:
    """DateTimeOriginal (0x9003) из APP1 Exif. С OffsetTimeOriginal (0x9011) — со смещением, иначе местное время."""
    if not blob.startswith(b"\xff\xd8"):
        return None
    i = 2
    while i + 4 <= len(blob):
        if blob[i] != 0xFF:
            return None
        marker = blob[i + 1]
        if marker == 0xD8 or 0xD0 <= marker <= 0xD7:  # маркеры без длины
            i += 2
            continue
        if marker == 0xDA:  # начало данных изображения: дальше EXIF не бывает
            return None
        size = struct.unpack(">H", blob[i + 2:i + 4])[0]
        if marker == 0xE1 and blob[i + 4:i + 10] == b"Exif\x00\x00":
            return _tiff_datetime(blob[i + 10:i + 2 + size])
        i += 2 + size
    return None


def _tiff_datetime(t: bytes) -> str | None:
    if t[:2] == b"II":
        e = "<"
    elif t[:2] == b"MM":
        e = ">"
    else:
        return None
    if struct.unpack(e + "H", t[2:4])[0] != 42:
        return None

    def entries(off: int) -> dict[int, tuple[int, int, bytes]]:
        n = struct.unpack(e + "H", t[off:off + 2])[0]
        out = {}
        for k in range(n):
            p = off + 2 + 12 * k
            tag, typ, count = struct.unpack(e + "HHI", t[p:p + 8])
            out[tag] = (typ, count, t[p + 8:p + 12])
        return out

    def ascii_value(entry: tuple[int, int, bytes] | None) -> str | None:
        if entry is None or entry[0] != 2:
            return None
        typ, count, raw = entry
        data = raw[:count] if count <= 4 else t[struct.unpack(e + "I", raw)[0]:][:count]
        return data.split(b"\x00")[0].decode("ascii", "replace").strip()

    ifd0 = entries(struct.unpack(e + "I", t[4:8])[0])
    exif = {}
    if 0x8769 in ifd0:
        exif = entries(struct.unpack(e + "I", ifd0[0x8769][2])[0])
    when = ascii_value(exif.get(0x9003)) or ascii_value(ifd0.get(0x0132))
    m = EXIF_DT.match(when or "")
    if not m or m.group(1) == "0000":
        return None
    iso = f"{m[1]}-{m[2]}-{m[3]}T{m[4]}:{m[5]}:{m[6]}"
    off = ascii_value(exif.get(0x9011)) or ""
    return iso + off if OFFSET.match(off) else iso


EPOCH_1904 = datetime(1904, 1, 1, tzinfo=timezone.utc)


def mvhd_datetime(f: BinaryIO) -> str | None:
    """creation_time из moov/mvhd (секунды с 1904 года, UTC). Ноль — не задано."""
    f.seek(0, 2)
    end = f.tell()
    moov = _find_box(f, 0, end, b"moov")
    if moov is None:
        return None
    mvhd = _find_box(f, *moov, b"mvhd")
    if mvhd is None:
        return None
    f.seek(mvhd[0])
    head = f.read(12)
    version = head[0]
    secs = struct.unpack(">Q", head[4:12])[0] if version == 1 else struct.unpack(">I", head[4:8])[0]
    if secs == 0:
        return None
    when = EPOCH_1904 + timedelta(seconds=secs)
    if not 1990 <= when.year <= 2100:
        return None
    return when.strftime("%Y-%m-%dT%H:%M:%SZ")


def _find_box(f: BinaryIO, start: int, end: int, name: bytes) -> tuple[int, int] | None:
    """(начало содержимого, конец) первого бокса name между start и end."""
    pos = start
    while pos + 8 <= end:
        f.seek(pos)
        size, typ = struct.unpack(">I4s", f.read(8))
        header = 8
        if size == 1:
            size = struct.unpack(">Q", f.read(8))[0]
            header = 16
        elif size == 0:
            size = end - pos
        if size < header:
            return None
        if typ == name:
            return pos + header, min(pos + size, end)
        pos += size
    return None


# --- метки на плане -----------------------------------------------------------------------------------------

EDGE_MM = 5.0  # точка на стене (в пределах 5 мм от контура) считается внутри


def floor_polygon(case: Case) -> list[tuple[float, float]]:
    if case.floorMm:
        return [(float(x), float(z)) for x, z in case.floorMm]
    W, D = case.roomMm.width, case.roomMm.depth
    return [(0.0, 0.0), (W, 0.0), (W, D), (0.0, D)]


def _inside(poly: list[tuple[float, float]], x: float, z: float) -> bool:
    hit = False
    for (px, pz), (qx, qz) in zip(poly, poly[1:] + poly[:1]):
        if (pz > z) != (qz > z) and x < px + (z - pz) * (qx - px) / (qz - pz):
            hit = not hit
    return hit


def _edge_dist(poly: list[tuple[float, float]], x: float, z: float) -> float:
    best = float("inf")
    for (ax, az), (bx, bz) in zip(poly, poly[1:] + poly[:1]):
        tx, tz = bx - ax, bz - az
        k = max(0.0, min(1.0, ((x - ax) * tx + (z - az) * tz) / max(tx * tx + tz * tz, 1e-9)))
        best = min(best, ((x - ax - tx * k) ** 2 + (z - az - tz * k) ** 2) ** 0.5)
    return best


def check_point(case: Case, point: list[float]) -> None:
    """Метка должна лежать в комнате: внутри контура пола (или на стене) и от пола до потолка."""
    x, y, z = point
    poly = floor_polygon(case)
    if not (_inside(poly, x, z) or _edge_dist(poly, x, z) <= EDGE_MM):
        raise MaterialError(f"точка ({x:.0f}, {z:.0f}) мм вне комнаты: метку можно поставить только внутри контура пола")
    H = case.roomMm.height
    if not -EDGE_MM <= y <= H + EDGE_MM:
        raise MaterialError(f"высота {y:.0f} мм вне комнаты: от 0 (пол) до {H:.0f} мм (потолок)")


# --- ID и ссылки -------------------------------------------------------------------------------------------


def next_id(case: Case, prefix: str) -> str:
    taken = set(case.index()) | {t.id for t in case.board.threads}
    n = 1
    while f"{prefix}_{n:02d}" in taken:
        n += 1
    return f"{prefix}_{n:02d}"


SECTION_RU = {
    "observations": "наблюдение", "statements": "показание", "measures": "замер", "patterns": "узор брызг",
    "stains": "пятно", "labResults": "результат анализа", "samples": "проба", "configs": "положение предмета",
    "checkpoints": "проход", "objects": "предмет", "places": "место", "surfaces": "поверхность",
    "sources": "материал", "openings": "проём", "furniture": "мебель",
}


def _mentions(value: Any, key: str, target: str) -> bool:
    if isinstance(value, dict):
        return any(_mentions(v, k, target) for k, v in value.items())
    if isinstance(value, list):
        return any(_mentions(v, key, target) for v in value)
    return value == target and (key.endswith("Id") or key.endswith("Ids") or key in ("from", "to", "from_"))


def references(case: Case, target: str, threads: list[Any] = (), skip: tuple[str, str] | None = None) -> list[str]:
    """Кто ссылается на target: «наблюдение obs_01», «нить th_02». skip=(раздел, поле) не считается
    (ссылки меток на материал снимаются автоматически)."""
    out = []
    for section in ID_SECTIONS:
        for item in getattr(case, section):
            if item.id == target:
                continue
            data = item.model_dump(by_alias=True)
            if skip and section == skip[0]:
                data.pop(skip[1], None)
            if _mentions(data, "", target):
                out.append(f"{SECTION_RU.get(section, section)} {item.id}")
    for th in [*case.board.threads, *threads]:
        if target in (th.from_, th.to):
            out.append(f"нить {th.id}")
    return sorted(set(out))
