"""Запуск агента под охраной стража: вызов модели → проверка → один повтор с ошибками → безопасный остаток."""
from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable, Generic, TypeVar

from backend.agents import audit, progress
from backend.agents.llm import LlmBadOutput, LlmClient, LlmReply
from backend.agents.prompts import Prompt
from backend.config import Settings
from contracts import GuardInfo, LlmInfo
from contracts.models import Thread, ThreadProposal

T = TypeVar("T")


@dataclass
class Runtime:
    """Что нужно агенту: клиент модели и каталог var/. В тестах подставляется клиент с поддельным транспортом."""

    client: LlmClient
    var_dir: Path

    @classmethod
    def default(cls) -> "Runtime":
        settings = Settings.from_env()
        return cls(LlmClient(settings), settings.var_dir)

    def client_for(self, agent: str) -> LlmClient:
        """Клиент модели этой роли. Без своих настроек роль работает общим клиентом; транспорт тот же (в тестах — поддельный)."""
        role = AGENT_ROLE.get(agent, agent)
        if role not in self.client.settings.llm_roles:
            return self.client
        return LlmClient(self.client.settings.for_role(role), self.client.transport)


# Имя агента в журнале → роль в настройках LLM_<РОЛЬ>_*.
# Сверка версии с уликами — работа той же роли детектива (одна модель — одна роль).
AGENT_ROLE = {"bpa": "bpa", "chem": "chem", "parser": "parse", "detective": "detective", "review": "detective"}


@dataclass
class Verdict(Generic[T]):
    """Решение стража: value — если всё чисто; salvage — что осталось после удаления нарушений."""

    value: T | None
    errors: list[str] = field(default_factory=list)
    salvage: T | None = None
    notes: list[str] = field(default_factory=list)


@dataclass
class Outcome(Generic[T]):
    value: T | None            # принятое (или урезанное); None — безопасный ответ без ИИ
    status: str                # accepted | salvaged | fallback
    llm: LlmInfo
    guard: GuardInfo


def dump_user(payload: dict[str, Any]) -> str:
    """Стабильная сериализация входа: один вход — один ключ кэша."""
    return json.dumps(payload, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def run_guarded(
    rt: Runtime, case_id: str, agent: str, prompt: Prompt, schema: dict[str, Any], payload: dict[str, Any],
    validate: Callable[[dict[str, Any]], Verdict[T]],
) -> Outcome[T]:
    """LlmUnavailable не перехватывается: её обрабатывает агент (ручной режим). Каждая попытка пишется в журнал."""
    system = prompt.render(schema)
    user = dump_user(payload)
    errors: list[str] = []
    first_rejected = False
    last_reply: LlmReply | None = None
    verdict: Verdict[T] = Verdict(None)
    client = rt.client_for(agent)
    for attempt in (1, 2):
        text = user if not errors else (
            user + "\n\nПредыдущий ответ отклонён проверкой. Исправь эти ошибки и ответь заново, "
            "не добавляя ничего нового:\n- " + "\n- ".join(errors[:10])
        )
        progress.emit({"type": "stage", "attempt": attempt, "agent": agent, "model": client.model,
                       "text": f"Модель {client.model} пишет ответ" if attempt == 1 else
                               "Страж вернул ответ на исправление — модель пишет заново"})
        try:
            reply = client.complete(system, text, schema, prompt.version)
            verdict = validate(reply.data)
        except LlmBadOutput as e:  # модель ответила не JSON: это тоже повод для повтора
            reply = LlmReply({}, False, client.model, prompt.version, 0)
            verdict = Verdict(None, [f"ответ не JSON: {e}"])
        last_reply = reply
        ok = verdict.value is not None and not verdict.errors
        progress.emit({"type": "guard", "attempt": attempt, "passed": ok, "errors": verdict.errors[:5],
                       "text": "Страж принял ответ" if ok else f"Страж нашёл нарушения: {len(verdict.errors)}"})
        first_rejected = first_rejected or (attempt == 1 and not ok)
        final = ok or attempt == 2
        outcome = "accepted" if ok else ("salvaged" if verdict.salvage is not None else "fallback") if final else "retry"
        audit.log_run(rt.var_dir, case_id, {
            "agent": agent, "model": reply.model, "promptVersion": prompt.version,
            "inputHash": audit.input_hash(system, text), "cached": reply.cached, "response": reply.data,
            "attempt": attempt, "guard": {"passed": ok, "errors": verdict.errors, "notes": verdict.notes},
            "final": final, "outcome": outcome, "firstAttemptRejected": first_rejected,
            "durationMs": reply.duration_ms,
        })
        if ok:
            break
        errors = verdict.errors

    assert last_reply is not None
    llm = LlmInfo(model=last_reply.model, promptVersion=prompt.version, cached=last_reply.cached, durationMs=last_reply.duration_ms)
    if verdict.value is not None and not verdict.errors:
        return Outcome(verdict.value, "accepted", llm, GuardInfo(passed=True, errors=[], retried=first_rejected))
    guard = GuardInfo(passed=False, errors=verdict.errors, retried=True)
    if verdict.salvage is not None:
        return Outcome(verdict.salvage, "salvaged", llm, guard)
    return Outcome(None, "fallback", llm, guard)


def thread_from_proposal(p: ThreadProposal, existing_ids: set[str]) -> Thread:
    """Нить от ИИ: origin=ai, status=proposed, детерминированный ID. В дело попадёт только после подтверждения человеком."""
    import hashlib

    base = "th_ai_" + hashlib.sha256(f"{p.from_}|{p.to}|{p.kind}".encode()).hexdigest()[:8]
    tid, n = base, 2
    while tid in existing_ids:
        tid, n = f"{base}_{n}", n + 1
    return Thread.model_validate({"id": tid, "from": p.from_, "to": p.to, "kind": p.kind, "origin": "ai", "status": "proposed", "note": p.note})
