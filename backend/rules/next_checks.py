"""Ранжирование проверок по числу различаемых пар версий."""
from itertools import combinations

from contracts import Check, Hypothesis, RankedCheck


def rank_checks(hypotheses: list[Hypothesis], checks: list[Check]) -> list[RankedCheck]:
    ranked = []
    for check in checks:
        known = [(h.id, check.outcomes[h.id]) for h in hypotheses
                 if check.outcomes.get(h.id) is not None]
        pairs = [[left, right] for (left, a), (right, b) in combinations(known, 2) if a != b]
        ranked.append(RankedCheck(checkId=check.id, label=check.label,
                                  diagnosticity=len(pairs), pairs=pairs))
    return sorted(ranked, key=lambda item: -item.diagnosticity)
