"""«Своё дело из скана» (задание 21): собирает два синтетических скана (tools/synth_scan.py), поднимает
`python -m backend --mode off` на чистой копии var/ и гоняет tests/e2e/scan.cjs — загрузка через реестр,
план и 3D прямоугольной и Г-образной комнаты, удаление своего дела, защита показательных.

    python tests/e2e/scan.py

Нужны собранный интерфейс (cd web && npm run build), Node и Playwright с Chromium. Скриншоты — в tests/e2e/out/scan/.
"""
from __future__ import annotations

import os
import subprocess
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from run import ROOT, free_port, wait_up  # noqa: E402

sys.path.insert(0, str(ROOT / "tools"))
import synth_scan  # noqa: E402


def main() -> int:
    port = free_port()
    with tempfile.TemporaryDirectory(prefix="nit-e2e-scan-") as tmp:
        rect = Path(tmp) / "komnata.nitscan"
        rect.write_bytes(synth_scan.build(synth_scan.lab_room()))
        l_room = Path(tmp) / "ugol.nitscan"
        l_room.write_bytes(synth_scan.build(synth_scan.l_room(), frames=False))
        env = {**os.environ, "NIT_VAR_DIR": str(Path(tmp) / "var")}
        server = subprocess.Popen([sys.executable, "-m", "backend", "--port", str(port), "--mode", "off"], cwd=ROOT, env=env)
        try:
            wait_up(f"http://127.0.0.1:{port}/api/health")
            e2e_env = {**os.environ, "NIT_E2E_BASE": f"http://127.0.0.1:{port}", "NIT_SCAN_RECT": str(rect), "NIT_SCAN_L": str(l_room)}
            return subprocess.run(["node", str(ROOT / "tests" / "e2e" / "scan.cjs")], cwd=ROOT, env=e2e_env).returncode
        finally:
            server.terminate()
            server.wait(10)


if __name__ == "__main__":
    raise SystemExit(main())
