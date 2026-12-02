"""Матрица несовместимостей конкурирующих версий."""
from decimal import Decimal

from backend.rules.verifier import ExpertContext, RuleContext, check_claim
from contracts import AchMatrix, Case, Hypothesis
from contracts.models import AchCell, AchRow


def build_matrix(case: Case, hypotheses: list[Hypothesis], ctx: RuleContext | ExpertContext | None = None) -> AchMatrix:
    weights = {source.id: source.reliabilityWeight for source in case.sources}
    if ctx is None:
        ctx = RuleContext()
    rows = []
    results = {}
    for hypothesis in hypotheses:
        cells = []
        for prediction in hypothesis.predictions:
            key = prediction.claim.model_dump_json()
            if key not in results:
                results[key] = check_claim(case, prediction.claim, ctx)
            result = results[key]
            mark = "?"
            if result.status not in ("unknown", "source_conflict"):
                confirmed = result.status in ("supported", "clearance_available")
                mark = "C" if confirmed == prediction.expect else "I"
            weight = min((weights[s] for s in result.sourceIds), default=1.0) if mark == "I" else 0
            cells.append(AchCell(predictionId=prediction.id, mark=mark, weight=weight, result=result))
        incompatible = [cell for cell in cells if cell.mark == "I"]
        score = sum(Decimal(str(cell.weight)) for cell in incompatible)
        rows.append(AchRow(hypothesisId=hypothesis.id, inconsistent=len(incompatible),
                           score=float(score), cells=cells))
    ranked = sorted(rows, key=lambda row: (row.score, row.inconsistent))
    return AchMatrix(rows=rows, ranking=[row.hypothesisId for row in ranked],
                     tie=len(ranked) >= 2 and ranked[0].score == ranked[1].score)
