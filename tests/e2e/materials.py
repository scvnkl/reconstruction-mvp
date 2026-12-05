"""«Материалы и метки своего дела» (задание 22): собирает Г-образную комнату и два фото с EXIF
(кадры синтетического скана, tools/synth_scan.py), поднимает `python -m backend --mode off` на чистой копии var/
и гоняет tests/e2e/materials.cjs — загрузка файлов, карточка с SHA-256, метки на плане, правка и удаление.

    python tests/e2e/materials.py

Нужны собранный интерфейс (cd web && npm run build), Node и Playwright с Chromium. Скриншоты — в tests/e2e/out/materials/.
"""
from __future__ import annotations

import io
import os
import struct
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from run import ROOT, free_port, wait_up  # noqa: E402

sys.path.insert(0, str(ROOT / "tools"))
import synth_scan  # noqa: E402


def with_exif(jpg: bytes, when: str, offset: str = "+03:00") -> bytes:
    """Вставить APP1 Exif с DateTimeOriginal и OffsetTimeOriginal сразу после SOI."""
    e = "<"
    exif_off = 8 + 2 + 12 + 4
    data_off = exif_off + 2 + 24 + 4
    ifd0 = struct.pack(e + "H", 1) + struct.pack(e + "HHII", 0x8769, 4, 1, exif_off) + struct.pack(e + "I", 0)
    entries, data = b"", b""
    for tag, value in ((0x9003, when), (0x9011, offset)):
        raw = value.encode() + b"\x00"
        entries += struct.pack(e + "HHII", tag, 2, len(raw), data_off + len(data))
        data += raw
    tiff = b"II" + struct.pack(e + "HI", 42, 8) + ifd0 + struct.pack(e + "H", 2) + entries + struct.pack(e + "I", 0) + data
    app1 = b"Exif\x00\x00" + tiff
    return jpg[:2] + b"\xff\xe1" + struct.pack(">H", len(app1) + 2) + app1 + jpg[2:]


def main() -> int:
    port = free_port()
    with tempfile.TemporaryDirectory(prefix="nit-e2e-materials-") as tmp:
        root = Path(tmp)
        (root / "ugol.nitscan").write_bytes(synth_scan.build(synth_scan.l_room(), frames=False))
        frames = zipfile.ZipFile(io.BytesIO(synth_scan.build(synth_scan.lab_room())))
        jpgs = sorted(n for n in frames.namelist() if n.endswith(".jpg"))
        (root / "IMG_2041.JPG").write_bytes(with_exif(frames.read(jpgs[3]), "2026:12:04 21:37:05"))
        (root / "IMG_2042.JPG").write_bytes(with_exif(frames.read(jpgs[9]), "2026:12:04 21:38:40"))
        (root / "protokol.pdf").write_bytes(b"%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n")
        (root / "setup.exe").write_bytes(b"MZ\x90\x00" + b"\x00" * 60)
        env = {**os.environ, "NIT_VAR_DIR": str(root / "var")}
        server = subprocess.Popen([sys.executable, "-m", "backend", "--port", str(port), "--mode", "off"], cwd=ROOT, env=env)
        try:
            wait_up(f"http://127.0.0.1:{port}/api/health")
            e2e_env = {**os.environ, "NIT_E2E_BASE": f"http://127.0.0.1:{port}", "NIT_FILES": str(root)}
            return subprocess.run(["node", str(ROOT / "tests" / "e2e" / "materials.cjs")], cwd=ROOT, env=e2e_env).returncode
        finally:
            server.terminate()
            server.wait(10)


if __name__ == "__main__":
    raise SystemExit(main())
