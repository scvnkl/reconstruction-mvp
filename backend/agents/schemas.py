"""Форматы ответов модели (то, что она возвращает) и приведение JSON-схем к виду, понятному локальным серверам.

Эти модели нестрогие к лишним полям: форму гарантирует режим JSON-схемы у сервера, а смысл — страж.
Утверждения у модели — в виде черновиков (время строкой «ЧЧ:ММ»): секунды считает сервер.
"""
from __future__ import annotations

import copy
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, TypeAdapter

from contracts.models import ClaimDraft, DraftClaim, Finding, Mechanism, ThreadProposal, Unresolved


class _Loose(BaseModel):
    model_config = ConfigDict(extra="ignore", populate_by_name=True)


class ExpertModelOutput(_Loose):
    findings: list[Finding] = Field(default_factory=list)
    limitations: list[str] = Field(default_factory=list)
    proposedThreads: list[ThreadProposal] = Field(default_factory=list)


class ParserModelOutput(_Loose):
    claims: list[DraftClaim] = Field(default_factory=list)
    unresolved: list[Unresolved] = Field(default_factory=list)


class ModelPrediction(_Loose):
    claim: ClaimDraft
    expect: bool
    rationale: str | None = None
    citations: list[str] = Field(default_factory=list)


class ModelHypothesis(_Loose):
    id: str
    title: str
    category: Literal["accident", "crime", "other"]
    mechanism: Mechanism | None = None
    predictions: list[ModelPrediction] = Field(default_factory=list)


class ModelOutcome(_Loose):
    hypothesisId: str
    optionIndex: int


class ModelCheck(_Loose):
    label: str
    options: list[str]
    outcomes: list[ModelOutcome] = Field(default_factory=list)


class DetectiveModelOutput(_Loose):
    hypotheses: list[ModelHypothesis] = Field(default_factory=list)
    checks: list[ModelCheck] = Field(default_factory=list)
    proposedThreads: list[ThreadProposal] = Field(default_factory=list)


class ModelPoint(_Loose):
    text: str
    citations: list[str] = Field(default_factory=list)


class ReviewModelOutput(_Loose):
    """Сверка версии криминалиста с уликами: вердикт, где версия расходится с уликами, что подтверждено, чего не хватает."""

    verdict: Literal["consistent", "inconsistent", "gaps"]
    summary: str
    wrong: list[ModelPoint] = Field(default_factory=list)
    supported: list[ModelPoint] = Field(default_factory=list)
    missing: list[str] = Field(default_factory=list)
    mechanism: Mechanism | None = None


_DROP = {"discriminator", "title", "pattern", "$schema", "examples"}


def model_schema(model: type[BaseModel]) -> dict[str, Any]:
    """JSON-схема модели для параметра `format`: ссылки раскрыты, служебные ключи убраны."""
    return inline_schema(TypeAdapter(model).json_schema(by_alias=True, mode="validation"))


def inline_schema(schema: dict[str, Any]) -> dict[str, Any]:
    """Раскрыть $ref/$defs и убрать ключи, которые грамматики llama.cpp и Ollama понимают плохо."""
    defs = schema.get("$defs", {})

    def walk(node: Any, stack: tuple[str, ...] = ()) -> Any:
        if isinstance(node, list):
            return [walk(x, stack) for x in node]
        if not isinstance(node, dict):
            return node
        if "$ref" in node:
            name = node["$ref"].rsplit("/", 1)[-1]
            if name in stack:
                raise ValueError(f"рекурсивная схема {name} не поддерживается")
            return walk(copy.deepcopy(defs[name]), stack + (name,))
        out = {k: walk(v, stack) for k, v in node.items() if k not in _DROP and k != "$defs"}
        if isinstance(node.get("properties"), dict):
            # В properties ключи — имена полей, а не служебные слова схемы: поле `title` или `description`
            # удалять нельзя, иначе модель не узнает о нём, а страж потребует его как обязательное.
            out["properties"] = {name: walk(sub, stack) for name, sub in node["properties"].items()}
        if "oneOf" in out:
            out["anyOf"] = out.pop("oneOf")
        return out

    return walk({k: v for k, v in schema.items() if k != "$defs"})
