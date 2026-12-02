"""Толкование расчёта брызг. Числа считает backend/experts/bpa.py; здесь — только объяснение под охраной стража."""
from __future__ import annotations

from typing import Any

from backend.agents.expert_common import explain
from backend.agents.runner import Runtime
from contracts import BpaResult, Case, DripResult, ExpertResponse


def explain_bpa(case: Case, bpa_result: BpaResult, context: dict[str, Any], rt: Runtime | None = None) -> ExpertResponse:
    """computed = bpa_result как есть; findings — только через страж.

    Без модели (off, недоступна, нет в кэше) — llmStatus off/unavailable, числа остаются.
    """
    pattern = case.get("patterns", bpa_result.patternId)
    computed = bpa_result.model_dump(mode="json", by_alias=True)
    payload = {
        "task": "explain_bpa",
        "pattern": {"id": pattern.id, "label": pattern.label, "kind": pattern.kind},
        "result": computed,
        "intervalPercent": [5, 95],
        "context": context,
    }
    computed_ids = {bpa_result.patternId, *bpa_result.stainIds}
    return explain(case, "bpa", "bpa", payload, computed, list(bpa_result.warnings), computed_ids, rt)


def explain_drip(case: Case, drip_result: DripResult, context: dict[str, Any], rt: Runtime | None = None) -> ExpertResponse:
    """Толкование дорожки капель: направление и согласованность R. computed = drip_result как есть."""
    pattern = case.get("patterns", drip_result.patternId)
    computed = drip_result.model_dump(mode="json", by_alias=True)
    payload = {
        "task": "explain_drip",
        "pattern": {"id": pattern.id, "label": pattern.label, "kind": pattern.kind},
        "result": computed,
        "context": context,
    }
    limitations = ["Направление дорожки показывает движение источника капель, но не то, кто или что его нёс."]
    computed_ids = {drip_result.patternId, *drip_result.stainIds}
    return explain(case, "bpa", "bpa", payload, computed, limitations, computed_ids, rt)
