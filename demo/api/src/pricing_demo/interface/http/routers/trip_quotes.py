from typing import Annotated, Any

from fastapi import APIRouter, Query

from pricing_demo.application.use_cases.quote_trip import QuoteTrip
from pricing_demo.application.use_cases.quote_trip_day import QuoteTripDay
from pricing_demo.interface.http.schemas import (
    ProblemDetails,
    TripDayQuoteResponse,
    TripQuoteResponse,
)

Responses = dict[int | str, dict[str, Any]]


def _problem(description: str) -> dict[str, Any]:
    return {"model": ProblemDetails, "description": description}


def build_trip_quotes_router(quote: QuoteTrip, quote_day: QuoteTripDay) -> APIRouter:
    router = APIRouter(prefix="/api/v1", tags=["trip-quotes"])

    @router.get(
        "/trip-quotes",
        operation_id="quoteTrip",
        summary="A trip between two points, quoted hub to hub from stored data",
        description=(
            "Reads the stored build and result only: no trip planner is called. Without a "
            "price the answer is 200 with the reason in `status`."
        ),
        response_model=TripQuoteResponse,
        responses={
            404: _problem(
                "`pricing_version_not_found`, or `no_result`: no slot of the version has a result"
            ),
            422: _problem(
                "`no_point`, `malformed_point`, `slot_unknown`, or the request is not valid"
            ),
            500: _problem("Unexpected error"),
        },
    )
    def quote_route(
        pricing_version: Annotated[str, Query(description="The pricing version's id.")],
        period: Annotated[
            str | None,
            Query(
                description="The slot, as `HHMM` (or a legacy period id or `mon-08` on a "
                "version priced as one period); the first slot with a result when absent."
            ),
        ] = None,
        from_point: Annotated[
            str | None, Query(alias="from", description="Point A as `lat,lon`.")
        ] = None,
        to_point: Annotated[
            str | None, Query(alias="to", description="Point B as `lat,lon`.")
        ] = None,
    ) -> TripQuoteResponse:
        return TripQuoteResponse.from_domain(
            quote.execute(pricing_version, period, from_point, to_point)
        )

    @router.get(
        "/trip-quotes/day",
        operation_id="quoteTripDay",
        summary="A trip between two points, priced at every slot of a pricing version",
        description=(
            "Reads the stored day only: no trip planner is called. One row per slot of the "
            "version, in time order, with the cheapest PT + bike trip price of the hub pair at "
            "that slot. Without a hub pair the answer is 200 with the reason in `status` and no "
            "slot."
        ),
        response_model=TripDayQuoteResponse,
        responses={
            404: _problem(
                "`pricing_version_not_found`, or `no_result`: no slot of the version has a result"
            ),
            422: _problem("`no_point`, `malformed_point`, or the request is not valid"),
            500: _problem("Unexpected error"),
        },
    )
    def quote_day_route(
        pricing_version: Annotated[str, Query(description="The pricing version's id.")],
        from_point: Annotated[
            str | None, Query(alias="from", description="Point A as `lat,lon`.")
        ] = None,
        to_point: Annotated[
            str | None, Query(alias="to", description="Point B as `lat,lon`.")
        ] = None,
    ) -> TripDayQuoteResponse:
        return TripDayQuoteResponse.from_domain(
            quote_day.execute(pricing_version, from_point, to_point)
        )

    return router
