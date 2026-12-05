"""Мебель и сценарии событий с предметами (задание 23).

PATCH  /api/cases/{id}/furniture/{furnitureId}   переставить, повернуть, поставить на опору, вернуть как в скане
POST   /api/cases/{id}/simulate                  рассчитать сценарий: траектории, силы, проверки (дело не меняется)
PUT    /api/cases/{id}/scenarios/{scenarioId}    сохранить сценарий в состоянии дела
DELETE /api/cases/{id}/scenarios/{scenarioId}    удалить сценарий
GET    /api/cases/{id}/scene-brief               описание места для модели ИИ (следующая версия)

Мебель переставляется только в своём деле: показательные не меняются (403). Сценарии и расчёт — в любом деле:
это версия событий, а не правка обстановки. Физику считает код (backend/layout.py, backend/simulate.py).
"""
from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Response

from backend.api.deps import case_or_404, get_storage
from backend.api.materials import _edit
from backend.layout import LayoutError, apply, place
from backend.simulate import ScenarioError, scene_brief, simulate, validate_scenario
from backend.storage import Storage
from contracts import Furniture, FurnitureMove, FurniturePatch, Scenario, SceneBrief, SimulationResult

router = APIRouter(prefix="/api/cases")


@router.patch("/{case_id}/furniture/{furniture_id}", response_model=FurnitureMove)
def patch_furniture(case_id: str, furniture_id: str, body: FurniturePatch,
                    storage: Storage = Depends(get_storage)) -> FurnitureMove:
    with _edit(storage, case_id) as (case, raw):
        try:
            boxes, support, notes = place(case, furniture_id, body)
        except KeyError as e:
            raise HTTPException(404, f"мебели {furniture_id} нет в деле") from e
        except LayoutError as e:
            raise HTTPException(422, str(e)) from e
        apply(raw, boxes, furniture_id if body.reset else None)
        moved = [Furniture.model_validate(x) for x in raw["furniture"] if x.get("id") in boxes]
    storage.log_event(case_id, "furniture_moved", furnitureId=furniture_id, moved=sorted(boxes), restsOn=support,
                      reset=body.reset)
    return FurnitureMove(furniture=moved, restsOn=support, notes=notes)


@router.post("/{case_id}/simulate", response_model=SimulationResult)
def post_simulate(case_id: str, body: Scenario, storage: Storage = Depends(get_storage)) -> SimulationResult:
    case = case_or_404(storage, case_id)
    try:
        return simulate(case, body)
    except ScenarioError as e:
        raise HTTPException(422, str(e)) from e


@router.put("/{case_id}/scenarios/{scenario_id}", response_model=Scenario)
def put_scenario(case_id: str, scenario_id: str, body: Scenario, storage: Storage = Depends(get_storage)) -> Scenario:
    case = case_or_404(storage, case_id)
    if body.id != scenario_id:
        raise HTTPException(422, f"id сценария в адресе ({scenario_id}) и в теле ({body.id}) различаются")
    errors = validate_scenario(case, body)
    if errors:
        raise HTTPException(422, "; ".join(errors))
    with storage.edit_state(case_id) as state:
        old = next((s for s in state.scenarios if s.id == scenario_id), None)
        if old is None and body.origin == "ai" and body.status != "proposed":
            raise HTTPException(422, "сценарий ИИ попадает в дело только предложенным (proposed): принимает его человек")
        state.scenarios = [s for s in state.scenarios if s.id != scenario_id] + [body]
    storage.log_event(case_id, "scenario_saved", scenarioId=scenario_id, steps=len(body.steps), origin=body.origin,
                      status=body.status)
    return body


@router.delete("/{case_id}/scenarios/{scenario_id}", status_code=204, response_class=Response)
def delete_scenario(case_id: str, scenario_id: str, storage: Storage = Depends(get_storage)) -> Response:
    case_or_404(storage, case_id)
    with storage.edit_state(case_id) as state:
        if all(s.id != scenario_id for s in state.scenarios):
            raise HTTPException(404, f"сценария {scenario_id} нет в деле")
        state.scenarios = [s for s in state.scenarios if s.id != scenario_id]
    storage.log_event(case_id, "scenario_deleted", scenarioId=scenario_id)
    return Response(status_code=204)


@router.get("/{case_id}/scene-brief", response_model=SceneBrief)
def get_scene_brief(case_id: str, storage: Storage = Depends(get_storage)) -> SceneBrief:
    case = case_or_404(storage, case_id)
    return scene_brief(case, storage.load_state(case_id))
