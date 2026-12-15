from collections.abc import Mapping
from typing import Protocol

from fastapi import APIRouter, Response

from pricing_demo.domain.pricing_versions import Origin
from pricing_demo.domain.system_status import ComponentName, ComponentState
from pricing_demo.interface.http.schemas import (
    ComponentAnswerRequest,
    CreatedCityDataset,
    PricingModelSettings,
    PricingVersionOriginRequest,
    TripPlannerGraphSettings,
)


class E2ETestSeam(Protocol):
    """What the end-to-end suite may change in an application that runs on fake adapters.

    No use case needs it, so it belongs to the delivery layer; infrastructure satisfies it
    structurally.
    """

    def set_component(self, name: ComponentName, state: ComponentState, reason: str | None) -> None:
        """Make a faked component answer as given.

        Raises ComponentNotControllable when the component is not faked and
        InvalidComponentStatus when the answer is not a valid status.
        """
        ...

    def insert_city_dataset(self) -> str:
        """Insert a fake city data set, with no file behind it; returns its id."""
        ...

    def set_pricing_model(self, settings: Mapping[str, object]) -> None:
        """Set what the fake pricing model does: `fail_at` (with its `slot`), `hold_at`,
        `hold_slot`, `routes_pace_ms`, `route_failures` and `licence_kind`."""
        ...

    def trip_planner_queries(self) -> list[Mapping[str, object]]:
        """The queries the fake routes steps would have sent the trip planner, in the order
        they were recorded since the last reset: `slot`, `date`, `time`, `arrive_by`."""
        ...

    def release_run(self, run_id: str) -> None:
        """Let the held step of the run finish."""
        ...

    def set_trip_planner_graph(self, settings: Mapping[str, str]) -> None:
        """Set what the fake graph fingerprints report: `bike_feed` (`frozen`, `live`) and
        `timetable` (`matching`, `other`)."""
        ...

    def set_pricing_version_origin(self, version_id: str, origin: Origin) -> None:
        """Set the origin of a sealed pricing version whose day is one slot at its data set's
        routing moment, and nothing else. Raises `PricingVersionNotFound`, and
        `NotOnePeriodShape` for any other version."""
        ...

    def reset(self) -> None:
        """Return the application to its initial state: fakes at their defaults, no stored data."""
        ...


def build_test_control_router(seam: E2ETestSeam) -> APIRouter:
    router = APIRouter(prefix="/api/test-control", include_in_schema=False)

    @router.put("/components/{name}", status_code=204)
    def set_component_answer(name: ComponentName, answer: ComponentAnswerRequest) -> Response:
        seam.set_component(name, answer.state, answer.reason)
        return Response(status_code=204)

    @router.post("/city-datasets", status_code=201)
    def insert_city_dataset() -> CreatedCityDataset:
        return CreatedCityDataset(id=seam.insert_city_dataset())

    @router.put("/pricing-model", status_code=204)
    def set_pricing_model(settings: PricingModelSettings) -> Response:
        values = settings.model_dump(mode="json")
        # An absent `route_failures` means none: the stored settings keep their earlier shape
        # until a test names a failed query.
        if not values["route_failures"]:
            del values["route_failures"]
        # The same for `licence_kind`: the stored settings name a kind only when a test does.
        if values["licence_kind"] is None:
            del values["licence_kind"]
        # And for `simulation_rule`: the worker uses `balanced-score` version 1 until a test
        # stages another rule.
        if values["simulation_rule"] is None:
            del values["simulation_rule"]
        # And for the slot of a failure or a hold: null acts on every slot, as before slots.
        if values["fail_at"] is not None and values["fail_at"]["slot"] is None:
            del values["fail_at"]["slot"]
        if values["hold_slot"] is None:
            del values["hold_slot"]
        seam.set_pricing_model(values)
        return Response(status_code=204)

    @router.get("/trip-planner-queries")
    def read_trip_planner_queries() -> list[Mapping[str, object]]:
        return seam.trip_planner_queries()

    @router.put("/trip-planner-graph", status_code=204)
    def set_trip_planner_graph(settings: TripPlannerGraphSettings) -> Response:
        seam.set_trip_planner_graph(settings.model_dump(mode="json"))
        return Response(status_code=204)

    @router.post("/runs/{run_id}/release", status_code=204)
    def release_run(run_id: str) -> Response:
        seam.release_run(run_id)
        return Response(status_code=204)

    @router.put("/pricing-versions/{version_id}/origin", status_code=204)
    def set_pricing_version_origin(
        version_id: str, request: PricingVersionOriginRequest
    ) -> Response:
        seam.set_pricing_version_origin(version_id, request.origin)
        return Response(status_code=204)

    @router.post("/reset", status_code=204)
    def reset() -> Response:
        seam.reset()
        return Response(status_code=204)

    return router
