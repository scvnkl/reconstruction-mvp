"""Журнал сервера для отладки: var/logs/nit.log (и старые файлы ротации).

    python tools/logs.py                 # последние 40 записей
    python tools/logs.py --errors        # только ошибки сервера и интерфейса, со стеком
    python tools/logs.py --id a3f9c2e1   # запись по коду ошибки с экрана
    python tools/logs.py --web           # только ошибки интерфейса
    python tools/logs.py --llm           # отказы модели (сеть, ключ, баланс, тайм-аут)

Ключей в журнале нет: сервер закрывает их перед записью.
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from backend.config import Settings  # noqa: E402
from backend.logs import log_path, read_log  # noqa: E402


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("-n", type=int, default=40, help="сколько последних записей (0 — все)")
    ap.add_argument("--errors", action="store_true", help="только ошибки")
    ap.add_argument("--web", action="store_true", help="только ошибки интерфейса")
    ap.add_argument("--llm", action="store_true", help="только отказы модели")
    ap.add_argument("--id", help="код ошибки")
    ap.add_argument("--var", type=Path, help="каталог var/ (по умолчанию из настроек)")
    a = ap.parse_args(argv)
    var = a.var or Settings.from_env().var_dir
    rows = read_log(var, limit=0, level="ERROR" if a.errors else None, source="web" if a.web else None, error_id=a.id)
    if a.llm:
        rows = [r for r in rows if r.get("event") == "llm_error"]
    rows = rows[-a.n:] if a.n else rows
    if not rows:
        print(f"Записей нет ({log_path(var)}).")
        return 0
    for r in rows:
        extra = {k: v for k, v in r.items() if k not in ("time", "level", "source", "event", "msg", "trace", "stack")}
        print(f"{r['time']}  {r['level']:<7} {r['source']:<6} {r['event']:<12} {r['msg']}")
        if extra:
            print("    " + ", ".join(f"{k}={v}" for k, v in extra.items()))
        for key in ("trace", "stack"):
            if r.get(key) and (a.errors or a.id):
                print("    " + str(r[key]).replace("\n", "\n    "))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
