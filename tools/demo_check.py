"""Проверка перед показом за полминуты: дело, медиа, интерфейс, порт, модели, кэш. Печатает чек-лист.

    python tools/demo_check.py               # для LLM_MODE из .env
    python tools/demo_check.py --mode cache  # как будет на показе
    python tools/demo_check.py --port 8000

✓ — готово, ! — работает, но с оговоркой, ✗ — показ сломается. Код выхода 1, если есть хотя бы один ✗.
Ничего не меняет: сценарий прогоняется на временной копии var/ с чистым состоянием дела.
"""
from __future__ import annotations

import argparse
import re
import socket
import subprocess
import sys
import tempfile
import time
from dataclasses import replace
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from demo_scenario import CASE, ROOT, copy_cache, run_steps  # noqa: E402

from backend.agents.llm import LlmClient  # noqa: E402
from backend.config import ROLES, Settings  # noqa: E402
from contracts import load_case  # noqa: E402

ROLE_LABEL = {"bpa": "эксперт по крови", "chem": "химик", "parse": "разбор показаний", "detective": "детектив"}
marks: list[str] = []


def say(mark: str, text: str) -> None:
    marks.append(mark)
    print(f" {mark}  {text}")


def check_case(case_id: str, cases_dir: Path) -> None:
    path = cases_dir / case_id / "case.json"
    r = subprocess.run([sys.executable, str(ROOT / "tools" / "check_case.py"), str(path)], capture_output=True, text=True)
    say("✓" if r.returncode == 0 else "✗", f"дело {case_id}: " + ("файл проверен" if r.returncode == 0 else (r.stdout + r.stderr).strip()[-300:]))
    case = load_case(path)
    media = [s.asset for s in case.sources if s.asset] + [a for a in (case.scene.meshAsset, case.scene.splatAsset) if a]
    missing = [a for a in media if not (cases_dir / case_id / a).is_file()]
    if missing:
        say("✗", f"нет файлов медиа: {', '.join(missing)}")
    elif media:
        say("✓", f"медиа на месте: {len(media)} файлов")
    else:
        say("!", "у материалов нет файлов-оригиналов: карточка покажет запись материала")
    say("✓" if case.scene.mode != "mesh" or case.scene.meshAsset else "!", f"сцена: режим «{case.scene.mode}»")


def check_web() -> None:
    index = ROOT / "web" / "dist" / "index.html"
    if not index.is_file():
        say("✗", "интерфейс не собран: cd web && npm run build")
        return
    html = index.read_text(encoding="utf-8")
    external = re.findall(r'(?:src|href)="(https?://[^"]+)"', html)
    refs = re.findall(r'(?:src|href)="/([^"]+)"', html)
    missing = [p for p in refs if not (ROOT / "web" / "dist" / p).is_file()]
    if external:
        say("✗", f"интерфейс грузит внешние адреса (без сети не откроется): {', '.join(external)}")
    elif missing:
        say("✗", f"в сборке нет файлов: {', '.join(missing)}")
    else:
        age_h = (time.time() - index.stat().st_mtime) / 3600
        say("✓", f"интерфейс собран, внешних адресов нет (сборке {age_h:.0f} ч)")


def check_port(host: str, port: int) -> None:
    with socket.socket() as s:
        busy = s.connect_ex((host, port)) == 0
    say("!" if busy else "✓", f"порт {port}: " + ("занят — сервер уже запущен или порт занят другой программой" if busy else "свободен"))


def check_models(s: Settings) -> None:
    if s.llm_mode == "off":
        say("!", "LLM_MODE=off: ИИ выключен, всё вручную")
        return
    seen: dict[tuple[str, str, str], bool] = {}
    for role in ROLES:
        rs = s.for_role(role)
        key = (rs.llm_provider, rs.llm_base_url, rs.llm_model)
        if rs.llm_provider == "off":
            say("!", f"{ROLE_LABEL[role]}: роль выключена")
            continue
        if key not in seen:
            seen[key] = LlmClient(rs).available(timeout_s=3.0)
        up = seen[key]
        where = "облако" if rs.llm_api_key or rs.llm_base_url.startswith("https://") else "локально"
        if s.llm_mode == "cache":
            say("✓" if up else "!", f"{ROLE_LABEL[role]}: {rs.llm_model} ({where}) — " + ("отвечает" if up else "не отвечает; в режиме cache не нужна"))
        else:
            say("✓" if up else "✗", f"{ROLE_LABEL[role]}: {rs.llm_model} ({where}) — " + ("отвечает" if up else "не отвечает: будет ручной режим"))


def check_cache(s: Settings, case_id: str) -> None:
    with tempfile.TemporaryDirectory(prefix="nit-check-") as tmp:
        settings = replace(s, llm_mode="cache", var_dir=Path(tmp))
        copy_cache(s.var_dir, settings.var_dir)
        started = time.perf_counter()
        rows = run_steps(settings, case_id)
        total = time.perf_counter() - started
    broken = [r for r in rows if r.http >= 400]
    for r in broken:
        say("✗", f"{r.step.label}: сервер ответил {r.http}")
    ai = [r for r in rows if r.step.role]
    hits = [r for r in ai if r.llm_status in ("ok", "fallback")]
    accepted = [r for r in ai if r.llm_status == "ok"]
    mark = "✓" if len(accepted) == len(ai) else ("✗" if s.llm_mode == "cache" else "!")
    say(mark, f"кэш ответов ИИ: найдено {len(hits)} из {len(ai)}, принято стражем {len(accepted)} (python tools/warm_cache.py)")
    for r in ai:
        if r.llm_status != "ok":
            print(f"      – {r.step.label}: " + ("нет в кэше" if r.llm_status == "unavailable" else "страж отклонил"))
    slow = max(rows, key=lambda r: r.ms)
    say("✓", f"сценарий из кэша: {total:.1f} с, самый долгий шаг — {slow.step.label.lower()} ({slow.ms} мс)")


def check_state(s: Settings, case_id: str) -> None:
    state = s.var_dir / case_id / "state.json"
    say("✓" if not state.exists() else "!", "состояние дела чистое" if not state.exists()
        else f"в {state} есть изменения: начните показ с чистого состояния, иначе ответы ИИ не найдутся в кэше")


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--mode", choices=["live", "cache", "off"])
    ap.add_argument("--port", type=int, default=8000)
    ap.add_argument("--case", default=CASE)
    args = ap.parse_args(argv)
    s = Settings.from_env()
    if args.mode:
        s = replace(s, llm_mode=args.mode)
    started = time.perf_counter()
    print(f"«Нить»: проверка перед показом · режим ИИ {s.llm_mode} · var: {s.var_dir}\n")
    check_case(args.case, s.cases_dir)
    check_web()
    check_port("127.0.0.1", args.port)
    check_models(s)
    check_cache(s, args.case)
    check_state(s, args.case)
    bad, warn = marks.count("✗"), marks.count("!")
    print(f"\nИтого: {len(marks) - bad - warn} готово, {warn} с оговоркой, {bad} сломается · {time.perf_counter() - started:.1f} с")
    return 1 if bad else 0


if __name__ == "__main__":
    raise SystemExit(main())
