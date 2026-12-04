"""Камера «План → 3D» и «Показать в 3D / на плане» (задание 20): поднимает `python -m backend --mode off`
на чистой копии var/ и гоняет tests/e2e/camera.cjs — совпадение первого кадра сверху с планом, наклон, подвод
к улике, прерывания, быстрые переключения, событие версии на плане, матрица → сцена → возврат,
«уменьшить движение» и браузер без WebGL.

    python tests/e2e/camera.py

Нужны собранный интерфейс (cd web && npm run build), Node и Playwright с Chromium. Скриншоты — в tests/e2e/out/camera/.
"""
from __future__ import annotations

import os
import subprocess
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from run import ROOT, free_port, wait_up  # noqa: E402


def main() -> int:
    port = free_port()
    with tempfile.TemporaryDirectory(prefix="nit-e2e-cam-") as tmp:
        env = {**os.environ, "NIT_VAR_DIR": str(Path(tmp) / "var")}
        server = subprocess.Popen([sys.executable, "-m", "backend", "--port", str(port), "--mode", "off"], cwd=ROOT, env=env)
        try:
            wait_up(f"http://127.0.0.1:{port}/api/health")
            e2e_env = {**os.environ, "NIT_E2E_BASE": f"http://127.0.0.1:{port}"}
            return subprocess.run(["node", str(ROOT / "tests" / "e2e" / "camera.cjs")], cwd=ROOT, env=e2e_env).returncode
        finally:
            server.terminate()
            server.wait(10)


if __name__ == "__main__":
    raise SystemExit(main())
