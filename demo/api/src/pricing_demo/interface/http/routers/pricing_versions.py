from typing import Annotated, Any

from fastapi import APIRouter, Query, Response

from pricing_demo.application.use_cases.create_pricing_version import CreatePricingVersion
from pricing_demo.application.use_cases.delete_pricing_version import DeletePricingVersion
from pricing_demo.application.use_cases.get_day import GetDay
from pricing_demo.application.use_cases.get_pricing_result import GetPricingResult
from pricing_demo.application.use_cases.get_pricing_version import GetPricingVersion
from pricing_demo.application.use_cases.get_run import GetRun
from pricing_demo.application.use_cases.list_hub_pair_results import ListHubPairResults
from pricing_demo.application.use_cases.list_hub_pair_slot_prices import ListHubPairSlotPrices
from pricing_demo.application.use_cases.list_hub_results import ListHubResults
from pricing_demo.application.use_cases.list_pricing_version_simulations import (
    ListPricingVersionSimulations,
)
from pricing_demo.application.use_cases.list_pricing_version_slots import ListPricingVersionSlots
from pricing_demo.application.use_cases.list_pricing_versions import ListPricingVersions
from pricing_demo.application.use_cases.run_pricing_slot import RunPricingSlot
from pricing_demo.application.use_cases.run_pricing_version import RunPricingVersion
from pricing_demo.application.use_cases.run_unpriced_slots import RunUnpricedSlots
from pricing_demo.application.use_cases.simulate_pricing_version import SimulatePricingVersion
from pricing_demo.application.use_cases.update_pricing_version import UpdatePricingVersion
from pricing_demo.interface.http.schemas import (
    CreatePricingVersionRequest,
    DayResource,
    HubPairResultList,
    HubPairResultResource,
    HubPairSlotPriceList,
    HubResultList,
    HubResultResource,
    PricingResultResponse,
    PricingVersionList,
    PricingVersionPatch,
    PricingVersionResource,
    PricingVersionSimulationList,
    PricingVersionSimulationResource,
    PricingVersionSlotList,
    ProblemDetails,
    RunResource,
    slot_selection,
)

Responses = dict[int | str, dict[str, Any]]


def _problem(description: str) -> dict[str, Any]:
    return {"model": ProblemDetails, "description": description}


UNEXPECTED: Responses = {500: _problem("Unexpected error")}
# The refusals of a day, in the order the first answers (story h1-5 criterion 1).
DAY_422 = (
    "the day breaks a rule, the first in this order answering: `time_not_allowed` (`from`, then "
    "`to`, off the 15-min grid of 0000 to 2345), `every_not_allowed` (not 15, 30, 60 or 120), "
    "`to_not_after_from`, `slot_not_on_grid` (a level at a time off the grid), "
    "`level_not_allowed` (not 10 to 300 in steps of 10); then, when the request sets a date "
    "other than the stored one, the dates' 409 and `date_not_offered`"
)
DATES_409 = (
    "the dates offered cannot be read: `trip_planner_unavailable`, `dates_unavailable`, "
    "`timetable_mismatch` or `bike_feed_live`; nothing is stored"
)
NOT_FOUND: Responses = {404: _problem("No pricing version has this id")}
NO_RESULT: Responses = {
    404: _problem(
        "`pricing_version_not_found`, or `no_result`: no slot of the version has a result (its "
        "latest pricing run has not succeeded, or a slot's solve, summary or one of its two "
        "simulations is missing)"
    ),
    422: _problem("`slot_unknown`: `period` names no slot of the version"),
}
# The 409 of the day routes, distinct from the result routes' 404 `no_result` (`NO_RESULT`).
DAY_NO_RESULT: Responses = {
    409: _problem(
        "`no_result`: the version is a draft, its day run is queued and has not started a slot, "
        "or it has no day run (every day run it had was cancelled while queued)"
    )
}
Period = Annotated[
    str | None,
    Query(
        description=(
            "The slot, as `HHMM`; on a version priced as one period also its legacy period "
            "id or `mon-08`. Absent: the first slot with a result. A slot without a result: the "
            "first slot with one, named in `slot_not_priced`."
        ),
    ),
]


def build_pricing_versions_router(
    create: CreatePricingVersion,
    list_versions: ListPricingVersions,
    get: GetPricingVersion,
    update: UpdatePricingVersion,
    delete: DeletePricingVersion,
    run_version: RunPricingVersion,
    get_run: GetRun,
    simulate_version: SimulatePricingVersion,
    list_simulations: ListPricingVersionSimulations,
    get_result: GetPricingResult,
    list_hub_pair_results: ListHubPairResults,
    list_hub_results: ListHubResults,
    list_slots: ListPricingVersionSlots,
    run_slot: RunPricingSlot,
    run_unpriced: RunUnpricedSlots,
    get_day: GetDay,
    hub_pair_slot_prices: ListHubPairSlotPrices,
) -> APIRouter:
    router = APIRouter(prefix="/api/v1", tags=["pricing-versions"])

    @router.post(
        "/instance-versions/{version_id}/pricing-versions",
        operation_id="createPricingVersion",
        summary="Start a pricing version (a draft) on a built instance version",
        status_code=201,
        response_model=PricingVersionResource,
        responses={
            201: {
                "description": "The draft",
                "headers": {"Location": {"description": "The draft", "schema": {"type": "string"}}},
            },
            404: _problem("No instance version has this id"),
            409: _problem(
                "The instance version is not built: `instance_not_built`; or the request sets a "
                f"date and {DATES_409}"
            ),
            422: _problem(
                "The request is not valid (`validation_failed`), `based_on` is not a version of "
                f"this one (`unknown_based_on`), or {DAY_422}"
            ),
            **UNEXPECTED,
        },
    )
    def create_route(
        version_id: str, request: CreatePricingVersionRequest, response: Response
    ) -> PricingVersionResource:
        view = create.execute(
            version_id,
            request.name,
            request.based_on,
            None if request.day is None else request.day.as_domain(),
            request.levels,
            request.stock_rule,
            request.stock_scale,
            request.pt_fare_intermodal_chf,
        )
        response.headers["Location"] = f"/api/v1/pricing-versions/{view.version.id}"
        return PricingVersionResource.from_view(view)

    @router.get(
        "/instance-versions/{version_id}/pricing-versions",
        operation_id="listPricingVersions",
        summary="The pricing versions of an instance version, in letter order",
        response_model=PricingVersionList,
        responses={404: _problem("No instance version has this id"), **UNEXPECTED},
    )
    def list_route(version_id: str) -> PricingVersionList:
        return PricingVersionList(
            items=[
                PricingVersionResource.from_view(view) for view in list_versions.execute(version_id)
            ]
        )

    @router.get(
        "/pricing-versions/{pricing_version_id}",
        operation_id="getPricingVersion",
        summary="One pricing version: goals, day, slots, state and rule results",
        response_model=PricingVersionResource,
        responses={**NOT_FOUND, **UNEXPECTED},
    )
    def get_route(pricing_version_id: str) -> PricingVersionResource:
        return PricingVersionResource.from_view(get.execute(pricing_version_id))

    @router.patch(
        "/pricing-versions/{pricing_version_id}",
        operation_id="updatePricingVersion",
        summary="Change the goals, the name, the day or the slots' levels of a draft; the answer "
        "reports every rule",
        response_model=PricingVersionResource,
        responses={
            **NOT_FOUND,
            409: _problem(
                "The version is saved: `version_sealed`; or the request changes the date and "
                f"{DATES_409}"
            ),
            422: _problem(
                "`validation_failed` (a value is not a JSON number, a field is not a goal, the "
                f"name, the day or the levels, or the name is blank), or {DAY_422}"
            ),
            **UNEXPECTED,
        },
    )
    def patch_route(pricing_version_id: str, patch: PricingVersionPatch) -> PricingVersionResource:
        return PricingVersionResource.from_view(
            update.execute(
                pricing_version_id,
                patch.changes(),
                patch.name,
                patch.day_change(),
                patch.levels_change(),
                *patch.stock_change(),
            )
        )

    @router.delete(
        "/pricing-versions/{pricing_version_id}",
        operation_id="deletePricingVersion",
        summary="Delete a pricing version (a draft is discarded)",
        status_code=204,
        response_class=Response,
        responses={
            **NOT_FOUND,
            409: _problem(
                "`run_active` (a run of the version is queued or running) or `is_showcase` "
                "(the version is the showcase)"
            ),
            **UNEXPECTED,
        },
    )
    def delete_route(pricing_version_id: str) -> Response:
        delete.execute(pricing_version_id)
        return Response(status_code=204)

    @router.post(
        "/pricing-versions/{pricing_version_id}/runs",
        operation_id="runPricingVersion",
        summary="Seal a draft and queue its day run (a slot runs again alone, through its slot's "
        "runs)",
        status_code=202,
        response_model=RunResource,
        responses={
            202: {
                "description": "The pricing run is queued; the body is the run",
                "headers": {
                    "Location": {
                        "description": "The run",
                        "schema": {"type": "string"},
                    }
                },
            },
            **NOT_FOUND,
            409: _problem(
                "`rule_broken` (the draft breaks a rule: `pricing_failures` lists each with its "
                "goal and value), `date_not_set` (the version's day has no date), `run_active` "
                "(`run_id` is the run), `already_run` (the version has a day run, or was priced "
                "as one period) or `bike_feed_live` (the trip planner the worker reports reads a "
                "live bike feed)"
            ),
            503: _problem(
                "`component_unavailable`: `reasons` names each component the run needs and lacks"
            ),
            **UNEXPECTED,
        },
    )
    def run_route(pricing_version_id: str, response: Response) -> RunResource:
        run = run_version.execute(pricing_version_id)
        response.headers["Location"] = f"/api/v1/runs/{run.id}"
        return RunResource.from_view(get_run.execute(run.id))

    @router.get(
        "/pricing-versions/{pricing_version_id}/slots",
        operation_id="listPricingVersionSlots",
        summary="Every slot of a version with its state merged across its pricing runs, and the "
        "version's state",
        response_model=PricingVersionSlotList,
        responses={**NOT_FOUND, **UNEXPECTED},
    )
    def list_slots_route(pricing_version_id: str) -> PricingVersionSlotList:
        return PricingVersionSlotList.from_view(list_slots.execute(pricing_version_id))

    @router.post(
        "/pricing-versions/{pricing_version_id}/slots/{slot}/runs",
        operation_id="runPricingVersionSlot",
        summary="Queue a run of one slot of a version whose day run has ended",
        status_code=202,
        response_model=RunResource,
        responses={
            202: {
                "description": "The slot's run is queued (scope `slot`); the body is the run",
                "headers": {"Location": {"description": "The run", "schema": {"type": "string"}}},
            },
            **NOT_FOUND,
            409: _problem(
                "The first in this order: `no_day_run` (a draft, or no ended day run), "
                "`date_not_served` (the day run failed: the trip planner does not serve its "
                "date), `run_active` (`run_id` is the run), `slot_priced`, `graph_changed` (the "
                "trip planner's graph is not the one the day run used, or none is known)"
            ),
            422: _problem("`slot_unknown`: `slot` names no slot of the version"),
            503: _problem(
                "`component_unavailable`: the worker has not reported the trip planner (before "
                "`graph_changed`), or a component a pricing run needs is not available; "
                "`reasons` names each"
            ),
            **UNEXPECTED,
        },
    )
    def run_slot_route(pricing_version_id: str, slot: str, response: Response) -> RunResource:
        run = run_slot.execute(pricing_version_id, slot)
        response.headers["Location"] = f"/api/v1/runs/{run.id}"
        return RunResource.from_view(get_run.execute(run.id))

    @router.post(
        "/pricing-versions/{pricing_version_id}/unpriced-slots/runs",
        operation_id="runUnpricedSlots",
        summary=(
            "Queue one run of every slot not priced of a version whose day run has ended, the "
            "slots one after the other"
        ),
        status_code=202,
        response_model=RunResource,
        responses={
            202: {
                "description": (
                    "The run is queued (scope `slots`: the four steps of each slot not priced, "
                    "in time order); the body is the run"
                ),
                "headers": {"Location": {"description": "The run", "schema": {"type": "string"}}},
            },
            **NOT_FOUND,
            409: _problem(
                "The first in this order: `no_day_run` (a draft, or no ended day run), "
                "`date_not_served` (the day run failed: the trip planner does not serve its "
                "date), `run_active` (`run_id` is the run), `all_slots_priced`, "
                "`graph_changed` (the trip planner's graph is not the one the day run used, or "
                "none is known)"
            ),
            503: _problem(
                "`component_unavailable`: the worker has not reported the trip planner (before "
                "`graph_changed`), or a component a pricing run needs is not available; "
                "`reasons` names each"
            ),
            **UNEXPECTED,
        },
    )
    def run_unpriced_route(pricing_version_id: str, response: Response) -> RunResource:
        run = run_unpriced.execute(pricing_version_id)
        response.headers["Location"] = f"/api/v1/runs/{run.id}"
        return RunResource.from_view(get_run.execute(run.id))

    @router.post(
        "/pricing-versions/{pricing_version_id}/simulations",
        operation_id="simulatePricingVersion",
        summary=(
            "Queue a simulation run: the stored solve of each priced slot, simulated again "
            "with the current rule"
        ),
        status_code=202,
        response_model=RunResource,
        responses={
            202: {
                "description": "The simulation run is queued; the body is the run",
                "headers": {"Location": {"description": "The run", "schema": {"type": "string"}}},
            },
            **NOT_FOUND,
            409: _problem(
                "`run_active` (`run_id` is the run), `no_result` (no slot of the version is "
                "priced) or `simulation_current` (every priced slot has both schemes simulated "
                "with the current rule)"
            ),
            503: _problem(
                "`component_unavailable`: no worker runs, or storage is down; `reasons` names each"
            ),
            **UNEXPECTED,
        },
    )
    def simulate_route(pricing_version_id: str, response: Response) -> RunResource:
        run = simulate_version.execute(pricing_version_id)
        response.headers["Location"] = f"/api/v1/runs/{run.id}"
        return RunResource.from_view(get_run.execute(run.id))

    @router.get(
        "/pricing-versions/{pricing_version_id}/simulations",
        operation_id="listPricingVersionSimulations",
        summary="Every stored simulation of a version, with its rule and whether it is current",
        response_model=PricingVersionSimulationList,
        responses={**NOT_FOUND, **UNEXPECTED},
    )
    def list_simulations_route(pricing_version_id: str) -> PricingVersionSimulationList:
        return PricingVersionSimulationList(
            items=[
                PricingVersionSimulationResource.from_view(item)
                for item in list_simulations.execute(pricing_version_id)
            ]
        )

    @router.get(
        "/pricing-versions/{pricing_version_id}/result",
        operation_id="getPricingResult",
        summary="The numbers of a finished version, each with its unit, its source and its group",
        response_model=PricingResultResponse,
        responses={**NO_RESULT, **UNEXPECTED},
    )
    def result_route(pricing_version_id: str, period: Period = None) -> PricingResultResponse:
        return PricingResultResponse.from_domain(get_result.execute(pricing_version_id, period))

    @router.get(
        "/pricing-versions/{pricing_version_id}/hub-pair-results",
        operation_id="listHubPairResults",
        summary="Per hub pair: the bike price, the travellers per mode and the options",
        response_model=HubPairResultList,
        responses={**NO_RESULT, **UNEXPECTED},
    )
    def hub_pair_results_route(pricing_version_id: str, period: Period = None) -> HubPairResultList:
        found, items = list_hub_pair_results.execute(pricing_version_id, period)
        return HubPairResultList(
            **slot_selection(found.slot, found.version.day.date if found.version.day else None),
            items=[HubPairResultResource.from_domain(item) for item in items],
        )

    @router.get(
        "/pricing-versions/{pricing_version_id}/hub-results",
        operation_id="listHubResults",
        summary="Per hub: the bike rides that start and end there and the mean bike price",
        response_model=HubResultList,
        responses={**NO_RESULT, **UNEXPECTED},
    )
    def hub_results_route(pricing_version_id: str, period: Period = None) -> HubResultList:
        found, items = list_hub_results.execute(pricing_version_id, period)
        return HubResultList(
            **slot_selection(found.slot, found.version.day.date if found.version.day else None),
            items=[HubResultResource.from_domain(item) for item in items],
        )

    @router.get(
        "/pricing-versions/{pricing_version_id}/day",
        operation_id="getPricingVersionDay",
        summary="The day of a version: every slot with its state and summary, the day's figures "
        "computed from the summarised slots, and the compute time of every run",
        response_model=DayResource,
        responses={**NOT_FOUND, **DAY_NO_RESULT, **UNEXPECTED},
    )
    def day_route(pricing_version_id: str) -> DayResource:
        return DayResource.from_view(get_day.execute(pricing_version_id))

    @router.get(
        "/pricing-versions/{pricing_version_id}/hub-pair-slot-prices",
        operation_id="listHubPairSlotPrices",
        summary="The mean bike price of every candidate hub pair at every slot",
        response_model=HubPairSlotPriceList,
        responses={**NOT_FOUND, **DAY_NO_RESULT, **UNEXPECTED},
    )
    def hub_pair_slot_prices_route(pricing_version_id: str) -> HubPairSlotPriceList:
        return HubPairSlotPriceList.from_domain(hub_pair_slot_prices.execute(pricing_version_id))

    return router
