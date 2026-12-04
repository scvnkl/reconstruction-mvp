"""Подписи для людей: имена записей дела, время часами, утверждение словами. Общие для отчёта и сверки версий."""
from __future__ import annotations

from typing import Any

from contracts import Case, t_to_clock

TEST = {
    "kastle_meyer": "Кастле — Майера",
    "luminol": "люминол",
    "leucomalachite_green": "лейкомалахитовый зелёный",
    "tetramethylbenzidine": "тетраметилбензидин",
}


def _num(v: float, digits: int = 0) -> str:
    s = f"{v:,.{digits}f}".replace(",", "\u00a0").replace(".", ",")
    return s.replace("-", "−")


class Names:
    def __init__(self, case: Case):
        self.case = case
        self.by_id: dict[str, Any] = {k: item for k, (_, item) in case.index().items()}

    def __call__(self, id_: str | None) -> str:
        if id_ is None:
            return "—"
        item = self.by_id.get(id_)
        label = getattr(item, "label", None) or getattr(item, "title", None)
        return label.split(",")[0].strip() if label else id_

    def clock(self, t: int | float) -> str:
        try:
            return t_to_clock(self.case, int(t))
        except ValueError:
            return f"{int(t)} с"

    def sources(self, ids: list[str]) -> str:
        """Материалы со ссылкой на оригинал: из отчёта до файла — один клик."""
        out = []
        for i in dict.fromkeys(ids):
            s = self.by_id.get(i)
            asset = getattr(s, "asset", None)
            name = f"{self(i)} (`{i}`)"
            out.append(f"[{name}](/api/cases/{self.case.id}/media/{asset})" if asset else name)
        return ", ".join(out) if out else "—"

    def claim(self, c: Any) -> str:
        n = self
        k = c.kind
        if k == "at":
            return f"{n(c.objectId)}: {n(c.placeId)} в {n.clock(c.t)}"
        if k == "throughout":
            return f"{n(c.objectId)}: всё время {n.clock(c.from_)}–{n.clock(c.to)} — {n(c.placeId)}"
        if k == "sometime":
            return f"{n(c.objectId)}: хотя бы раз {n.clock(c.from_)}–{n.clock(c.to)} — {n(c.placeId)}"
        if k == "no_entry":
            return f"{n(c.checkpointId)}: никто не вошёл {n.clock(c.from_)}–{n.clock(c.to)}"
        if k == "clearance":
            cond = "условия подтверждены" if c.conditionsConfirmed else "условия не подтверждены"
            return f"{n(c.configId)} проходит через {n(c.openingId)} ({cond})"
        if k == "blood_origin":
            where = f" в зоне «{n(c.placeId)}»" if c.placeId else ""
            return f"{n(c.patternId)}: источник{where} на высоте {_num(c.heightMm[0])}–{_num(c.heightMm[1])} мм"
        if k == "drip_direction":
            return f"{n(c.patternId)}: след ведёт из зоны «{n(c.fromPlaceId)}» в зону «{n(c.toPlaceId)}»"
        if k == "substance_present":
            return f"{n(c.sampleId)}: есть вещество {c.substanceId}"
        if k == "presumptive_test":
            return f"{n(c.sampleId)}: проба {TEST.get(c.test, c.test)} положительная"
        return k
