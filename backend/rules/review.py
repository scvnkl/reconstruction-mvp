"""Сверка версии криминалиста с уликами — алгоритмом, без модели (задание 14).

Источники вывода только два: матрица ACH (предсказания версии против материалов) и физика события
(механизм, высота головы, досягаемость, перемещение тела). Если хоть одно из них расходится с уликами,
версия «не согласуется» — это решает код, а не модель: ИИ потом читает тот же вывод и не может его смягчить.
"""
from __future__ import annotations

from typing import Callable

from contracts import AchMatrix, EventPlan, Hypothesis, PhysicsReport
from contracts.models import AchRow, Claim, ReviewPoint, ReviewSide, VersionReview

Describe = Callable[[Claim], str]

SUMMARY = {
    "inconsistent": "Версия расходится с уликами: ниже — где именно. Версию нужно исправить или отбросить.",
    "consistent": "Опровергающих улик нет, и материалы подтверждают версию в проверенных пунктах.",
    "gaps": "Опровергающих улик нет, но и подтверждений по материалам мало: решать рано.",
}


def _ach_points(h: Hypothesis, row: AchRow | None, describe: Describe) -> tuple[list[ReviewPoint], list[ReviewPoint], list[str]]:
    wrong: list[ReviewPoint] = []
    good: list[ReviewPoint] = []
    missing: list[str] = []
    if row is None:
        return wrong, good, missing
    preds = {p.id: p for p in h.predictions}
    for cell in row.cells:
        p = preds[cell.predictionId]
        said = f"Версия ждёт, что «{describe(p.claim)}» — {'верно' if p.expect else 'неверно'}"
        if cell.mark == "I":
            wrong.append(ReviewPoint(text=f"{said}; материалы говорят иное: {cell.result.reason}", sourceIds=cell.result.sourceIds))
        elif cell.mark == "C":
            good.append(ReviewPoint(text=f"{said}; материалы подтверждают: {cell.result.reason}", sourceIds=cell.result.sourceIds))
        else:
            missing.append(f"{said}; проверить нечем: {cell.result.reason}")
    return wrong, good, missing


def _physics_points(plan: EventPlan | None) -> tuple[list[ReviewPoint], list[ReviewPoint], list[str], bool]:
    """(расхождения, подтверждения, пробелы, есть ли подтверждение именно уликами)."""
    wrong: list[ReviewPoint] = []
    good: list[ReviewPoint] = []
    missing: list[str] = []
    by_evidence = False
    if plan is None:
        return wrong, good, missing, by_evidence
    if plan.mechanism is None:
        missing.append(f"Физика события: {plan.summary}")
    for k in plan.checks:
        basis = "по уликам" if k.basis == "evidence" else "по словам версии"
        text = f"Физика — {k.label.lower()} ({basis}): {k.reason}"
        if k.status == "contradicted":
            wrong.append(ReviewPoint(text=text, sourceIds=k.sourceIds))
        elif k.status == "supported":
            good.append(ReviewPoint(text=text, sourceIds=k.sourceIds))
            by_evidence = by_evidence or k.basis == "evidence"
        else:
            missing.append(text)
    return wrong, good, missing, by_evidence


def server_side(h: Hypothesis, row: AchRow | None, plan: EventPlan | None, describe: Describe) -> ReviewSide:
    """Вывод алгоритма по одной версии. «Согласуется» — только если что-то подтверждено материалами, а не словами версии."""
    aw, ag, am = _ach_points(h, row, describe)
    pw, pg, pm, by_evidence = _physics_points(plan)
    wrong, good, missing = aw + pw, ag + pg, am + pm
    if wrong:
        verdict = "inconsistent"
    elif ag or by_evidence:
        verdict = "consistent"
    else:
        verdict = "gaps"
    return ReviewSide(verdict=verdict, summary=SUMMARY[verdict], wrong=wrong, supported=good, missing=missing,
                      mechanism=plan.mechanism if plan else None)


def server_reviews(hypotheses: list[Hypothesis], ach: AchMatrix, physics: PhysicsReport,
                   describe: Describe) -> list[VersionReview]:
    rows = {r.hypothesisId: r for r in ach.rows}
    plans = {p.hypothesisId: p for p in physics.plans}
    return [VersionReview(hypothesisId=h.id, title=h.title, server=server_side(h, rows.get(h.id), plans.get(h.id), describe))
            for h in hypotheses]
