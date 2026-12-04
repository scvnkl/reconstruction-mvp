"""Адаптер локальной языковой модели: `complete_json(system, user, schema) -> dict`.

Провайдеры: `ollama` (родной /api/chat, `format` = JSON-схема), `openai_compat` (LM Studio, llama.cpp server,
облачные API с OpenAI-совместимым входом, например Qwen в Alibaba Cloud Model Studio) и `off`.
Ключ облачного API приходит из настроек (переменная окружения) и уходит только в заголовок Authorization:
его нет ни в журнале запусков, ни в кэше, ни в тексте ошибок. Режимы (LLM_MODE): `live` — вызвать модель и записать ответ в кэш; `cache` — только ответы из кэша;
`off` — без ИИ. Недоступность и промах кэша — явная `LlmUnavailable`, а не пустой ответ.
temperature 0 и фиксированный seed: один вход — один ответ.
"""
from __future__ import annotations

import json
import re
import time
from dataclasses import dataclass, field
from typing import Any, Callable, Literal

import httpx

from backend.agents import progress
from backend.agents.cache import LlmCache, cache_key
from backend.config import Settings

SEED = 0
NUM_CTX = 8192


class LlmUnavailable(RuntimeError):
    """Модель недоступна. kind: off — ручной режим; cache_miss — в режиме cache нет ответа; unavailable — не ответила."""

    def __init__(self, message: str, kind: Literal["off", "cache_miss", "unavailable"] = "unavailable"):
        super().__init__(message)
        self.kind = kind


class LlmBadOutput(ValueError):
    """Модель ответила, но это не JSON."""


@dataclass(frozen=True)
class LlmRequest:
    provider: str
    base_url: str
    model: str
    system: str
    user: str
    schema: dict[str, Any]
    timeout_s: float
    seed: int = SEED
    api_key: str = field(default="", repr=False)
    # Потоковый вывод: кусочки ответа по мере генерации (text, kind), kind — "answer" или "think" (рассуждение).
    # Без него запрос обычный, ответ приходит целиком.
    on_delta: Callable[[str, str], None] | None = field(default=None, repr=False, compare=False)


@dataclass
class LlmReply:
    data: dict[str, Any]
    cached: bool
    model: str
    prompt_version: str
    duration_ms: int
    raw: str = ""


Transport = Callable[[LlmRequest], str]

# Временные сбои облака (перегрузка, лимит запросов, обрыв связи) повторяем; ошибки ключа, модели и баланса — нет.
RETRY_STATUS = (429, 500, 502, 503, 504)
RETRY_PAUSES_S = (2.0, 5.0)
RETRY_AFTER_MAX_S = 20.0
_sleep = time.sleep


def _post(url: str, body: dict[str, Any], headers: dict[str, str], timeout: float) -> httpx.Response:
    """POST с повторами при временных сбоях. Долгий ответ (ReadTimeout) не повторяется: модель уже думала весь таймаут."""
    for attempt, pause in enumerate((*RETRY_PAUSES_S, None)):
        try:
            r = httpx.post(url, json=body, headers=headers, timeout=timeout)
        except (httpx.ConnectError, httpx.ConnectTimeout, httpx.RemoteProtocolError, httpx.ReadError):
            if pause is None:
                raise
            _sleep(pause)
            continue
        if r.status_code not in RETRY_STATUS or pause is None:
            return r
        after = r.headers.get("retry-after", "")
        _sleep(min(float(after), RETRY_AFTER_MAX_S) if after.replace(".", "", 1).isdigit() else pause)
    raise AssertionError("недостижимо")


def explain_status(code: int, text: str) -> str:
    """Причина отказа сервера модели по-русски: что поправить в .env. Ключ в текст не попадает (его нет в ответе)."""
    low = text.lower()
    if code in (401, 403):
        why = "ключ не принят: проверьте LLM_API_KEY или LLM_<РОЛЬ>_API_KEY и что ключ выпущен для этого адреса"
    elif code == 402 or any(w in low for w in ("balance", "insufficient", "недостаточно", "баланс")):
        why = "не хватает денег на балансе аккаунта"
    elif code in (400, 404) and "model" in low:
        why = "модель не найдена: проверьте id модели — берите его из каталога (например qwen-3-6-plus), а не название со страницы"
    elif code == 404:
        why = "неверный адрес: в BASE_URL пишите https://proxy.gen-api.ru/v1, путь /chat/completions адаптер добавит сам"
    elif code == 429:
        why = "слишком много запросов: лимит сервиса, повторы не помогли"
    elif code >= 500:
        why = "сервер модели временно не отвечает, повторы не помогли"
    else:
        why = "сервер отклонил запрос"
    return f"сервер модели вернул {code}: {why}. Ответ сервера: {text[:200]}"


def _sse_piece(line: str) -> tuple[str, str] | None:
    """Кусочек ответа из строки потока OpenAI-совместимого сервера: «data: {...}». None — служебная строка."""
    if not line.startswith("data:"):
        return None
    data = line[5:].strip()
    if not data or data == "[DONE]":
        return None
    choices = json.loads(data).get("choices") or [{}]
    delta = choices[0].get("delta") or {}
    think = delta.get("reasoning_content") or delta.get("reasoning") or ""
    return (delta.get("content") or "", think)


def _ndjson_piece(line: str) -> tuple[str, str] | None:
    """Кусочек ответа Ollama: одна JSON-строка {"message": {"content": …, "thinking": …}, "done": …}."""
    if not line.strip():
        return None
    msg = json.loads(line).get("message") or {}
    return (msg.get("content") or "", msg.get("thinking") or "")


def _stream(url: str, body: dict[str, Any], headers: dict[str, str], req: LlmRequest,
            piece: Callable[[str], tuple[str, str] | None], whole: Callable[[dict[str, Any]], str]) -> str:
    """Потоковый POST: кусочки уходят в req.on_delta, возвращается весь ответ. Повторы — как у _post, но только
    пока не пришло ни одного кусочка. Сервер, который поток не умеет, отвечает целиком (application/json) — берём так."""
    assert req.on_delta is not None
    deadline = time.monotonic() + req.timeout_s
    for pause in (*RETRY_PAUSES_S, None):
        got = False
        try:
            with httpx.stream("POST", url, json=body, headers=headers, timeout=req.timeout_s) as r:
                if r.status_code in RETRY_STATUS and pause is not None:
                    r.read()
                    after = r.headers.get("retry-after", "")
                    _sleep(min(float(after), RETRY_AFTER_MAX_S) if after.replace(".", "", 1).isdigit() else pause)
                    continue
                if r.status_code >= 400:
                    r.read()
                    r.raise_for_status()
                if r.headers.get("content-type", "").startswith("application/json"):  # NDJSON Ollama — это поток
                    text = whole(json.loads(r.read()))
                    req.on_delta(text, "answer")
                    return text
                parts: list[str] = []
                for line in r.iter_lines():
                    if time.monotonic() > deadline:
                        raise httpx.ReadTimeout("общий тайм-аут потока")
                    p = piece(line)
                    if p is None:
                        continue
                    answer, think = p
                    if think:
                        got = True
                        req.on_delta(think, "think")
                    if answer:
                        got = True
                        parts.append(answer)
                        req.on_delta(answer, "answer")
                return "".join(parts)
        except (httpx.ConnectError, httpx.ConnectTimeout, httpx.RemoteProtocolError, httpx.ReadError):
            if pause is None or got:
                raise
            _sleep(pause)
    raise AssertionError("недостижимо")


def http_transport(req: LlmRequest) -> str:
    """Один HTTP-запрос к серверу модели; возвращает текст ответа модели. С req.on_delta — потоком."""
    base = req.base_url.rstrip("/")
    messages = [{"role": "system", "content": req.system}, {"role": "user", "content": req.user}]
    try:
        if req.provider == "ollama":
            body = {
                "model": req.model, "messages": messages, "stream": req.on_delta is not None, "format": req.schema,
                "think": False, "options": {"temperature": 0, "seed": req.seed, "num_ctx": NUM_CTX},
            }
            if req.on_delta:
                return _stream(f"{base}/api/chat", body, {}, req, _ndjson_piece, lambda d: d["message"]["content"])
            r = _post(f"{base}/api/chat", body, {}, req.timeout_s)
            r.raise_for_status()
            return r.json()["message"]["content"]
        if req.provider == "openai_compat":
            url = f"{base}/chat/completions" if base.endswith("/v1") else f"{base}/v1/chat/completions"
            body = {
                "model": req.model, "messages": messages, "temperature": 0, "seed": req.seed,
                "response_format": {"type": "json_schema", "json_schema": {"name": "answer", "schema": req.schema, "strict": True}},
            }
            if _is_dashscope(base):
                body["enable_thinking"] = False  # гибридные Qwen: без «размышлений», только ответ
            headers = _auth(req.api_key)
            if req.on_delta:
                whole = lambda d: d["choices"][0]["message"]["content"]  # noqa: E731
                try:
                    return _stream(url, {**body, "stream": True}, headers, req, _sse_piece, whole)
                except httpx.HTTPStatusError as e:
                    if e.response.status_code != 400 or "response_format" not in e.response.text:
                        raise
                    body = {**body, "response_format": {"type": "json_object"}}
                    return _stream(url, {**body, "stream": True}, headers, req, _sse_piece, whole)
            r = _post(url, body, headers, req.timeout_s)
            if r.status_code == 400 and "response_format" in r.text:
                # Сервер не умеет строгую JSON-схему: просим просто JSON-объект, схема уже есть в системном промпте.
                r = _post(url, {**body, "response_format": {"type": "json_object"}}, headers, req.timeout_s)
            r.raise_for_status()
            return r.json()["choices"][0]["message"]["content"]
    except httpx.TimeoutException as e:
        raise LlmUnavailable(f"модель не ответила за {req.timeout_s:g} с", "unavailable") from e
    except httpx.HTTPStatusError as e:
        raise LlmUnavailable(explain_status(e.response.status_code, e.response.text), "unavailable") from e
    except httpx.HTTPError as e:
        raise LlmUnavailable(f"сервер модели недоступен ({req.base_url}): {e}", "unavailable") from e
    except (KeyError, IndexError, ValueError) as e:
        raise LlmUnavailable(f"неожиданный ответ сервера модели: {e}", "unavailable") from e
    raise LlmUnavailable(f"неизвестный провайдер {req.provider!r}", "off")


def _is_dashscope(base_url: str) -> bool:
    return "dashscope" in base_url or "aliyuncs.com" in base_url


def _auth(api_key: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {api_key}"} if api_key else {}


_THINK = re.compile(r"<think>.*?</think>", re.DOTALL)


def parse_json_reply(raw: str) -> dict[str, Any]:
    """JSON-объект из текста ответа. Убирает <think>…</think> и обёртку ```json."""
    text = _THINK.sub("", raw).strip()
    text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text)
    for candidate in (text, text[text.find("{"): text.rfind("}") + 1] if "{" in text else ""):
        try:
            data = json.loads(candidate)
        except ValueError:
            continue
        if isinstance(data, dict):
            return data
    raise LlmBadOutput("ответ модели не является JSON-объектом")


class LlmClient:
    def __init__(self, settings: Settings | None = None, transport: Transport | None = None):
        self.settings = settings or Settings.from_env()
        self.transport = transport or http_transport
        self.cache = LlmCache(self.settings.var_dir / "cache" / "llm")

    @property
    def model(self) -> str:
        return self.settings.llm_model

    def complete(self, system: str, user: str, schema: dict[str, Any], prompt_version: str = "adhoc") -> LlmReply:
        s = self.settings
        if not s.llm_enabled:
            raise LlmUnavailable("ИИ выключен: ручной режим", "off")
        key = cache_key(s.llm_model, prompt_version, system, user, schema)
        started = time.perf_counter()
        if s.llm_mode == "cache":
            record = self.cache.get(key)
            if record is None:
                raise LlmUnavailable("ответа нет в кэше, а режим LLM_MODE=cache не вызывает модель", "cache_miss")
            raw = record.get("raw", "") or json.dumps(record["response"], ensure_ascii=False)
            _replay(raw)
            return LlmReply(record["response"], True, s.llm_model, prompt_version, 0, record.get("raw", ""))
        streamed = [False]

        def on_delta(text: str, kind: str) -> None:
            streamed[0] = True
            progress.emit({"type": "delta", "kind": kind, "text": text})

        try:
            raw = self.transport(LlmRequest(s.llm_provider, s.llm_base_url, s.llm_model, system, user, schema,
                                            s.llm_timeout_s, api_key=s.llm_api_key,
                                            on_delta=on_delta if progress.active() else None))
        except LlmUnavailable as e:
            from backend import logs
            logs.event(logs.logging.WARNING, "llm_error", str(e), model=s.llm_model, provider=s.llm_provider,
                       kind=e.kind, promptVersion=prompt_version)
            raise
        if progress.active() and not streamed[0]:
            progress.emit({"type": "delta", "kind": "answer", "text": raw})  # транспорт без потока: весь ответ разом
        data = parse_json_reply(raw)
        self.cache.put(key, {"model": s.llm_model, "promptVersion": prompt_version, "response": data, "raw": raw})
        return LlmReply(data, False, s.llm_model, prompt_version, int((time.perf_counter() - started) * 1000), raw)

    def available(self, timeout_s: float = 2.0) -> bool:
        """Отвечает ли сервер модели (для /api/health). Модель не вызывается."""
        s = self.settings
        if not s.llm_enabled:
            return False
        try:
            base = s.llm_base_url.rstrip("/")
            if s.llm_provider == "ollama":
                url = f"{base}/api/tags"
            else:
                url = f"{base}/models" if base.endswith("/v1") else f"{base}/v1/models"
            return httpx.get(url, headers=_auth(s.llm_api_key), timeout=timeout_s).is_success
        except httpx.HTTPError:
            return False


def _replay(raw: str, chunk: int = 48) -> None:
    """Ответ из кэша — тем же потоком, кусочками: интерфейс показывает его так же, как живой (с пометкой «из кэша»)."""
    if not progress.active():
        return
    for i in range(0, len(raw), chunk):
        progress.emit({"type": "delta", "kind": "answer", "text": raw[i:i + chunk], "cached": True})


def complete_json(system: str, user: str, schema: dict[str, Any], prompt_version: str = "adhoc",
                  client: LlmClient | None = None) -> dict[str, Any]:
    """Короткая форма: только JSON ответа."""
    return (client or LlmClient()).complete(system, user, schema, prompt_version).data
