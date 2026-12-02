"""Иерархия мест и их координаты на плане XZ."""
from contracts.models import Case, Place


def relation(case: Case, obs_place: str, claim_place: str) -> str:
    parents = {place.id: place.parentId for place in case.places}

    def ancestors(place_id):
        chain = set()
        while place_id in parents and place_id not in chain:
            chain.add(place_id)
            place_id = parents[place_id]
        return chain

    if claim_place in ancestors(obs_place):
        return "inside"
    if obs_place in ancestors(claim_place):
        return "coarser"
    return "disjoint"


def centroid(place: Place | None) -> tuple[float, float] | None:
    if place and place.rectMm:
        left, near, right, far = place.rectMm
        return (left + right) / 2, (near + far) / 2
    if place and place.pointMm:
        return place.pointMm[0], place.pointMm[2]
    return None
