from typing import Annotated, Any

from fastapi import APIRouter, Query

from pricing_demo.application.use_cases.compare_pricing_versions import ComparePricingVersions
from pricing_demo.interface.http.schemas import ComparisonResponse, ProblemDetails

Responses = dict[int | str, dict[str, Any]]


def _problem(description: str) -> dict[str, Any]:
    return {"model": ProblemDetails, "description": description}


def build_comparisons_router(compare: ComparePricingVersions) -> APIRouter:
    router = APIRouter(prefix="/api/v1", tags=["comparisons"])

    @router.get(
        "/comparisons",
        operation_id="comparePricingVersions",
        summary="Two to four finished pricing versions of one instance version, side by side",
        response_model=ComparisonResponse,
        responses={
            404: _problem("`pricing_version_not_found`"),
            409: _problem(
                "`different_instances`: the versions belong to different instance versions, or "
                "`no_result`: a version has no priced slot"
            ),
            422: _problem(
                "`version_count_out_of_range`: fewer than two or more than four versions, "
                "`slot_unknown`: `period` is neither an `HHMM` nor the legacy key of a version "
                "priced as one period, or the request is not valid"
            ),
            500: _problem("Unexpected error"),
        },
    )
    def compare_route(
        pricing_versions: Annotated[
            str, Query(description="Two to four pricing version ids, separated by commas.")
        ],
        period: Annotated[
            str | None,
            Query(
                description="The time compared, as `HHMM`, read in every version: a version "
                "that has no slot at that time answers `slot_present: false`, one that does not "
                "price it `slot_state: not_priced`, and only the versions priced there enter the "
                "table and the differences. The legacy period id or `mon-08` reads `0830` in "
                "every version when one of them is priced as one period. Absent: the earliest "
                "priced slot time among the versions (`slot_defaulted`)."
            ),
        ] = None,
    ) -> ComparisonResponse:
        ids = [item.strip() for item in pricing_versions.split(",") if item.strip()]
        return ComparisonResponse.from_domain(compare.execute(ids, period))

    return router
