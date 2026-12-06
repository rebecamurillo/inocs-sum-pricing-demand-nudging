from typing import Annotated, Any

from fastapi import APIRouter, Query

from pricing_demo.application.use_cases.list_route_options import ListRouteOptions
from pricing_demo.interface.http.schemas import ProblemDetails, RouteOptionList


def _problem(description: str) -> dict[str, Any]:
    return {"model": ProblemDetails, "description": description}


def build_route_options_router(list_route_options: ListRouteOptions) -> APIRouter:
    router = APIRouter(prefix="/api/v1", tags=["route-options"])

    @router.get(
        "/route-options",
        operation_id="listRouteOptions",
        summary="The stored options of one hub pair of a pricing version's slot, with legs and "
        "geometry",
        description=(
            "The slot's options, read through the routes it used. Each leg says whether its "
            "line follows a street path, a timetable shape or a straight line."
        ),
        response_model=RouteOptionList,
        responses={
            404: _problem(
                "`pricing_version_not_found`, `no_result` (no slot of the version has a "
                "result), or `hub_pair_not_found`"
            ),
            422: _problem("`slot_unknown`, or the request is not valid"),
            500: _problem("Unexpected error"),
        },
    )
    def route_options_route(
        pricing_version: Annotated[str, Query(description="The pricing version's id.")],
        origin_hub: Annotated[str, Query(description="The origin hub's id.")],
        destination_hub: Annotated[str, Query(description="The destination hub's id.")],
        period: Annotated[
            str | None,
            Query(
                description="The slot, as `HHMM` (or a legacy period id or `mon-08` on a "
                "version priced as one period); the first slot with a result when absent."
            ),
        ] = None,
    ) -> RouteOptionList:
        return RouteOptionList.from_domain(
            list_route_options.execute(pricing_version, period, origin_hub, destination_hub)
        )

    return router
