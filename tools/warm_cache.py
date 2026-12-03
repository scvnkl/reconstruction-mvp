"""Прогреть кэш ответов модели для показа: все запросы ИИ демо-сценария в режиме live.

    python tools/warm_cache.py                # в var/cache/llm (или NIT_VAR_DIR)
    python tools/warm_cache.py --var var-demo

Сценарий идёт на временной копии с чистым состоянием дела: ваше состояние в var/ не меняется, туда копируются
только новые ответы модели. Модели ролей и ключ берутся из .env, как у сервера; на показе запускайте сервер
с теми же LLM_*_MODEL, иначе ключи кэша не совпадут. Потом проверьте: python tools/demo_check.py.
"""
from __future__ import annotations

import argparse
import sys
import tempfile
from dataclasses import replace
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from demo_scenario import CASE, copy_cache, run_steps, table  # noqa: E402

from backend.config import Settings  # noqa: E402


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--var", type=Path, help="каталог var/ показа (по умолчанию NIT_VAR_DIR или var/)")
    ap.add_argument("--case", default=CASE)
    args = ap.parse_args(argv)

    base = Settings.from_env()
    target = args.var or base.var_dir
    if base.llm_provider == "off" and not base.llm_roles:
        print("LLM_PROVIDER=off: прогревать нечего. Включите модель в .env.", file=sys.stderr)
        return 2
    with tempfile.TemporaryDirectory(prefix="nit-warm-") as tmp:
        settings = replace(base, llm_mode="live", var_dir=Path(tmp))
        copy_cache(target, settings.var_dir)  # уже прогретое не спрашиваем у модели повторно
        rows = run_steps(settings, args.case)
        added = copy_cache(settings.var_dir, target)
    print(table(rows))
    ai = [r for r in rows if r.step.role]
    ok = [r for r in ai if r.llm_status == "ok"]
    print(f"\nОтвечено моделью и принято стражем: {len(ok)} из {len(ai)}. Новых ответов в {target / 'cache' / 'llm'}: {added}.")
    bad = [r for r in ai if r.llm_status != "ok"]
    for r in bad:
        why = {"unavailable": "модель недоступна", "off": "роль выключена", "fallback": "страж отклонил ответ"}.get(r.llm_status, r.llm_status)
        print(f"  ✗ {r.step.label}: {why}. {r.note}".rstrip())
    return 0 if not bad else 1


if __name__ == "__main__":
    raise SystemExit(main())
