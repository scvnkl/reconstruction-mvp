"""Сквозной тест в обоих режимах показа: поднимает `python -m backend` и гоняет tests/e2e/demo.cjs.

    python tests/e2e/run.py                 # режимы cache и off
    python tests/e2e/run.py --modes off
    python tests/e2e/run.py --no-webgl      # то же без WebGL: сцена переходит на план

Каждый режим — на временной копии var/ с чистым состоянием дела. В режим cache копируются ответы
из var/cache/llm (прогрев: python tools/warm_cache.py). Скриншоты — в tests/e2e/out/.
Нужны собранный интерфейс (cd web && npm run build), Node и Playwright с Chromium.
"""
from __future__ import annotations

import argparse
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def wait_up(url: str, timeout_s: float = 20) -> None:
    deadline = time.time() + timeout_s
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(url, timeout=2) as r:
                if r.status == 200:
                    return
        except OSError:
            time.sleep(0.3)
    raise RuntimeError(f"сервер не поднялся: {url}")


def run_mode(mode: str, webgl: bool) -> int:
    port = free_port()
    with tempfile.TemporaryDirectory(prefix=f"nit-e2e-{mode}-") as tmp:
        var = Path(tmp) / "var"
        cache = Path(os.environ.get("NIT_VAR_DIR", ROOT / "var")) / "cache" / "llm"
        if mode == "cache" and cache.is_dir():
            shutil.copytree(cache, var / "cache" / "llm")
        env = {**os.environ, "NIT_VAR_DIR": str(var)}
        server = subprocess.Popen([sys.executable, "-m", "backend", "--port", str(port), "--mode", mode], cwd=ROOT, env=env)
        try:
            wait_up(f"http://127.0.0.1:{port}/api/health")
            e2e_env = {**os.environ, "NIT_E2E_BASE": f"http://127.0.0.1:{port}", "NIT_E2E_MODE": mode + ("" if webgl else "-nowebgl"),
                       "NIT_E2E_WEBGL": "1" if webgl else "0"}
            return subprocess.run(["node", str(ROOT / "tests" / "e2e" / "demo.cjs")], cwd=ROOT, env=e2e_env).returncode
        finally:
            server.terminate()
            server.wait(10)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--modes", nargs="+", default=["cache", "off"], choices=["live", "cache", "off"])
    ap.add_argument("--no-webgl", action="store_true")
    args = ap.parse_args()
    codes = {m: run_mode(m, not args.no_webgl) for m in args.modes}
    print("\nИтог: " + ", ".join(f"{m} — {'зелёный' if c == 0 else 'красный'}" for m, c in codes.items()))
    return 0 if not any(codes.values()) else 1


if __name__ == "__main__":
    raise SystemExit(main())
