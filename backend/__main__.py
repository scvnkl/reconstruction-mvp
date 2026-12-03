"""Запуск одной командой: интерфейс, API и медиа с одного адреса.

    python -m backend                 # http://127.0.0.1:8000
    python -m backend --port 8080
    python -m backend --mode cache    # то же, что LLM_MODE=cache: ответы ИИ только из кэша

Интерфейс берётся из web/dist (собрать: cd web && npm run build). Внешних адресов и CDN нет.
"""
from __future__ import annotations

import argparse
import os
import sys

from backend.config import ROOT


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="python -m backend", description="Сервер «Нити»: интерфейс, API и медиа")
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--port", type=int, default=8000)
    ap.add_argument("--mode", choices=["live", "cache", "off"], help="режим ИИ; по умолчанию — из .env или live")
    args = ap.parse_args(argv)
    if args.mode:
        os.environ["LLM_MODE"] = args.mode
    if not (ROOT / "web" / "dist" / "index.html").is_file():
        print("Интерфейс не собран: выполните `cd web && npm install && npm run build`. Пока работает только API.", file=sys.stderr)

    import uvicorn

    print(f"«Нить»: http://{args.host}:{args.port}/  (остановить — Ctrl+C)")
    uvicorn.run("backend.app:app", host=args.host, port=args.port, log_level="warning")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
