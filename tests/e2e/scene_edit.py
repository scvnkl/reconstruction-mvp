"""Тема, региональный стандарт, перестановка мебели и сценарий событий (задание 23): собирает прямоугольную комнату
синтетического скана (tools/synth_scan.py), поднимает `python -m backend --mode off` на чистой копии var/
и гоняет tests/e2e/scene_edit.cjs.

    python tests/e2e/scene_edit.py

Нужны собранный интерфейс (cd web && npm run build), Node и Playwright с Chromium. Скриншоты — в tests/e2e/out/scene_edit/.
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
    with tempfile.TemporaryDirectory(prefix="nit-e2e-scene-edit-") as tmp:
        root = Path(tmp)
        (root / "komnata.nitscan").write_bytes(synth_scan.build(synth_scan.lab_room(), frames=False))
        env = {**os.environ, "NIT_VAR_DIR": str(root / "var")}
        server = subprocess.Popen([sys.executable, "-m", "backend", "--port", str(port), "--mode", "off"], cwd=ROOT, env=env)
        try:
            wait_up(f"http://127.0.0.1:{port}/api/health")
            e2e_env = {**os.environ, "NIT_E2E_BASE": f"http://127.0.0.1:{port}", "NIT_FILES": str(root)}
            return subprocess.run(["node", str(ROOT / "tests" / "e2e" / "scene_edit.cjs")], cwd=ROOT, env=e2e_env).returncode
        finally:
            server.terminate()
            server.wait(10)


if __name__ == "__main__":
    raise SystemExit(main())
