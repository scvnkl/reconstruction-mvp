"""Толкование химии. Числа считает backend/experts/chem.py; здесь — объяснение под охраной стража."""
from __future__ import annotations

from typing import Any

from backend.agents.expert_common import explain
from backend.agents.runner import Runtime
from contracts import Case, ChemMatch, ExpertResponse, PresumptiveResult


def explain_chem(
    case: Case, match: ChemMatch | None, presumptive: list[PresumptiveResult], context: dict[str, Any],
    rt: Runtime | None = None,
) -> ExpertResponse:
    """Что результат значит и чего он не доказывает. Без имён людей и выводов о виновности."""
    computed = {
        "match": match.model_dump(mode="json") if match else None,
        "presumptive": [p.model_dump(mode="json") for p in presumptive],
    }
    payload = {"task": "explain_chem", **computed, "context": context}
    computed_ids: set[str] = set()
    if match:
        computed_ids |= {match.sampleId, *([match.labResultId] if match.labResultId else [])}
    for p in presumptive:
        computed_ids |= {p.sampleId, *p.labResultIds}
    limitations = [match.libraryNote] if match and match.libraryNote else []
    return explain(case, "chem", "chem", payload, computed, limitations, computed_ids, rt)
