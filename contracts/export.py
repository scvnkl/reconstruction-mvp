"""Экспорт JSON Schema из моделей контракта.

    python -m contracts.export

Пишет:
- contracts/generated/case.schema.json — схема файла дела;
- contracts/generated/<Model>.schema.json — схемы ответов API (как их отдаёт сервер: все поля заполнены);
- contracts/generated/Claim.schema.json, ClaimDraft.schema.json — входные форматы утверждений;
- contracts/generated/bundle.schema.json — всё вместе, из неё `npm run gen:types`
  в web/ делает web/src/types/generated.ts.
"""
from __future__ import annotations

import json
from pathlib import Path

from pydantic import BaseModel, TypeAdapter
from pydantic.json_schema import models_json_schema

from contracts import models as m

OUT = Path(__file__).parent / "generated"

# Модели, которые видит интерфейс или возвращает API
EXPORTED: list[type[BaseModel]] = [
    m.Case, m.CaseView, m.CaseState, m.CaseSummary, m.Health,
    m.Result, m.Draft, m.Hypothesis, m.Check, m.Thread, m.ThreadProposal,
    m.Finding, m.ExpertResponse, m.BpaResult, m.DripResult, m.ChemMatch, m.PresumptiveResult,
    m.AchMatrix, m.RankedCheck, m.Clarification, m.PhysicsReport, m.EventPlan, m.PhysicsCheck, m.PhysicsFact,
    m.VersionReview, m.ReviewSide, m.ReviewPoint, m.ReviewRequest,
    m.ThreadCreate, m.ThreadUpdate, m.BpaRequest, m.ChemRequest, m.ClaimCheckRequest, m.ClaimCheckItem,
    m.ClaimCheckResponse, m.ParseResponse, m.DetectiveResponse, m.HypothesesUpdate, m.RunsResponse,
    m.AgentEvent, m.ClientErrorReport, m.ClientErrorAck, m.ScanReport, m.ScanImportResponse,
    m.SourcePatch, m.MarkIn, m.MarkPatch,
    m.FurniturePatch, m.FurnitureMove, m.Scenario, m.ScenarioStep, m.SimulationResult, m.SimStep, m.SimPose,
    m.SimCheck, m.SceneBrief, m.BriefItem, m.ReportOptions,
]
UNIONS = {"Claim": m.Claim, "ClaimDraft": m.ClaimDraft}


def _strip_titles(node):
    """Убрать заголовки полей: json2ts делает из них лишние типы-псевдонимы (Id18, Kind3…)."""
    if isinstance(node, dict):
        props = node.get("properties")
        if isinstance(props, dict):
            for sub in props.values():
                if isinstance(sub, dict):
                    sub.pop("title", None)
        for v in node.values():
            _strip_titles(v)
    elif isinstance(node, list):
        for v in node:
            _strip_titles(v)
    return node


def _dump(path: Path, schema: dict) -> None:
    _strip_titles(schema)
    path.write_text(json.dumps(schema, ensure_ascii=False, indent=2, sort_keys=False) + "\n", encoding="utf-8")


def main() -> None:
    OUT.mkdir(exist_ok=True)
    for model in EXPORTED:
        if model is m.Case:
            continue  # Case.schema.json и case.schema.json совпали бы на macOS и Windows
        _dump(OUT / f"{model.__name__}.schema.json", model.model_json_schema(by_alias=True, mode="serialization"))
    # Входные форматы — в режиме проверки: поля со значением по умолчанию необязательны
    _dump(OUT / "case.schema.json", m.Case.model_json_schema(by_alias=True, mode="validation"))
    for name, union in UNIONS.items():
        _dump(OUT / f"{name}.schema.json", TypeAdapter(union).json_schema(by_alias=True, mode="validation"))

    # Общая схема (форма ответов сервера): одна корневая запись со ссылкой на каждую модель → один файл типов TypeScript
    _, defs = models_json_schema([(x, "serialization") for x in EXPORTED], by_alias=True,
                                 ref_template="#/$defs/{model}")
    all_defs = dict(defs.get("$defs", {}))
    for name, union in UNIONS.items():
        sch = TypeAdapter(union).json_schema(by_alias=True, mode="serialization", ref_template="#/$defs/{model}")
        all_defs.update(sch.pop("$defs", {}))
        all_defs[name] = sch
    names = [x.__name__ for x in EXPORTED] + list(UNIONS)
    bundle = {
        "$schema": "https://json-schema.org/draft/2020-12/schema",
        "title": "NitContracts",
        "description": "Сгенерировано python -m contracts.export. Не править руками.",
        "type": "object",
        "properties": {n: {"$ref": f"#/$defs/{n}"} for n in names},
        "required": names,
        "additionalProperties": False,
        "$defs": all_defs,
    }
    _dump(OUT / "bundle.schema.json", bundle)
    print(f"схемы записаны в {OUT}: {len(EXPORTED) + len(UNIONS)} моделей, {len(all_defs)} определений")


if __name__ == "__main__":
    main()
