"""Живая проверка моделей всех ролей ИИ: ключ, адрес, id модели, баланс и ответ строго по JSON-схеме.

    python tools/llm_ping.py                  # все роли
    python tools/llm_ping.py --role detective

Каждой роли (bpa, chem, parse, detective) уходит один крошечный запрос мимо кэша — это стоит несколько токенов.
Роли с одинаковыми провайдером, адресом, моделью и ключом проверяются одним запросом. Ключ не печатается.
`/api/health` проверяет только, что сервер отвечает; эта проверка — что модель роли действительно отвечает по схеме.
Код выхода 1, если хотя бы одна включённая роль не ответила.
"""
from __future__ import annotations

import argparse
import sys
import time
from dataclasses import dataclass
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from backend.agents.llm import LlmBadOutput, LlmRequest, LlmUnavailable, Transport, http_transport, parse_json_reply  # noqa: E402
from backend.config import ROLES, Settings  # noqa: E402

LABEL = {"bpa": "эксперт по крови", "chem": "химик", "parse": "разбор показаний", "detective": "детектив и сверка версий"}
WORD = "нить"
SCHEMA = {
    "type": "object",
    "properties": {"ok": {"type": "boolean"}, "echo": {"type": "string"}},
    "required": ["ok", "echo"],
    "additionalProperties": False,
}
SYSTEM = 'Это проверка связи. Ответь только JSON-объектом вида {"ok": true, "echo": "<слово из запроса>"} без пояснений.'
USER = f"Слово: {WORD}"


@dataclass
class Ping:
    role: str
    provider: str
    model: str
    base_url: str
    ok: bool
    ms: int
    note: str


def ping_role(settings: Settings, role: str, transport: Transport = http_transport, _seen: dict | None = None) -> Ping:
    rs = settings.for_role(role)
    if rs.llm_provider == "off":
        return Ping(role, "off", "—", "—", True, 0, "роль выключена (LLM_PROVIDER=off): ручной режим")
    key = (rs.llm_provider, rs.llm_base_url, rs.llm_model, rs.llm_api_key)
    if _seen is not None and key in _seen:
        first = _seen[key]
        return Ping(role, rs.llm_provider, rs.llm_model, rs.llm_base_url, first.ok, 0, f"та же модель, что у роли «{LABEL[first.role]}» — проверена одним запросом")
    started = time.perf_counter()
    try:
        raw = transport(LlmRequest(rs.llm_provider, rs.llm_base_url, rs.llm_model, SYSTEM, USER, SCHEMA,
                                   rs.llm_timeout_s, api_key=rs.llm_api_key))
        data = parse_json_reply(raw)
        ok = data.get("ok") is True and str(data.get("echo", "")).strip().lower() == WORD
        note = "отвечает по JSON-схеме" if ok else f"ответила не по заданию: {str(data)[:120]}"
    except LlmUnavailable as e:
        ok, note = False, str(e)
    except LlmBadOutput as e:
        ok, note = False, f"ответ не JSON: {e}"
    result = Ping(role, rs.llm_provider, rs.llm_model, rs.llm_base_url, ok, int((time.perf_counter() - started) * 1000), note)
    if _seen is not None:
        _seen[key] = result
    return result


def main(argv: list[str] | None = None, transport: Transport = http_transport, settings: Settings | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--role", choices=ROLES, action="append", help="проверить только эту роль (можно несколько раз)")
    args = ap.parse_args(argv)
    s = settings or Settings.from_env()
    if s.llm_mode != "live":
        print(f"LLM_MODE={s.llm_mode}: сервер не будет звать модели, но проверка всё равно идёт вживую.")
    seen: dict = {}
    rows = [ping_role(s, role, transport, seen) for role in (args.role or ROLES)]
    for r in rows:
        mark = "✓" if r.ok else "✗"
        where = f"{r.provider} · {r.model} · {r.base_url}" if r.provider != "off" else "выключена"
        print(f" {mark}  {LABEL[r.role]:<26} {where}  [{r.ms} мс]\n     {r.note}")
    bad = [r for r in rows if not r.ok]
    print(f"\nОтвечают: {len(rows) - len(bad)} из {len(rows)}." + ("" if not bad else " Что поправить — docs/cloud-models.md, «Частые ошибки»."))
    return 1 if bad else 0


if __name__ == "__main__":
    raise SystemExit(main())
