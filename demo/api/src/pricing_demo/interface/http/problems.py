import logging
import re
from collections.abc import Mapping
from dataclasses import dataclass
from http import HTTPStatus

import fastapi.exceptions
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

from pricing_demo.application.errors import (
    BikeStationFetchFailed,
    BusShapeMatchingFailed,
    ComponentNotControllable,
    GraphBuildFailed,
    GtfsCopyChanged,
    InvalidProbeSet,
    InvalidStreetExtract,
    InvalidTimetable,
    NoCityDataYet,
    OtherTimetableInGraphFolder,
    PackageDefaultsMissing,
    SolveNotFound,
    SolveNotVerifiable,
    StreetExtractNotFound,
    UnknownCityDataset,
    UnknownStartVersion,
    VersionNotBuilt,
)
from pricing_demo.domain.builds import (
    AlreadyBuilt,
    ComponentUnavailable,
    DraftChanged,
    RuleBroken,
    RunActive,
)
from pricing_demo.domain.city_datasets import (
    BikeFeedLive,
    DatesUnavailable,
    DisjointAreas,
    TimetableMismatch,
    TripPlannerUnavailable,
)
from pricing_demo.domain.city_instances import (
    CityInstanceNameTaken,
    CityInstanceNotFound,
    DraftExists,
    InstanceVersionNotFound,
    InvalidInstanceName,
    VersionSealed,
)
from pricing_demo.domain.comparison import DifferentInstances, VersionCountOutOfRange
from pricing_demo.domain.day_grid import EveryNotAllowed, ToNotAfterFrom
from pricing_demo.domain.errors import DomainError
from pricing_demo.domain.failure_codes import UnknownFailureCode
from pricing_demo.domain.play_bundle import PlayBundleRefused
from pricing_demo.domain.play_data import NoTuesdayOffered, NoWorkerRunning, PlayBuildFailed
from pricing_demo.domain.play_export import (
    FlatKeysDiffer,
    InstanceKeysDiffer,
    NoTravellerPair,
    PlayDayNotStored,
    PlayInstanceNotBuilt,
    PlayRunsReportMissing,
    PlaySlotNotReadable,
    TripKeyNotUnique,
)
from pricing_demo.domain.play_sets import PlaySetNotFound, PlaySetRefused
from pricing_demo.domain.pricing_rules import PricingRuleBroken
from pricing_demo.domain.pricing_versions import (
    AllSlotsPriced,
    AlreadyRun,
    DateNotOffered,
    DateNotServed,
    DateNotSet,
    GraphChanged,
    HasPricingVersions,
    InstanceNotBuilt,
    IsShowcase,
    LevelNotAllowed,
    NoDayRun,
    NoResult,
    NoShowcase,
    NotOnePeriodShape,
    PricingVersionNotFound,
    ResultNotFound,
    SimulationCurrent,
    SlotNotOnGrid,
    SlotPriced,
    StockRuleNotAllowed,
    StockScaleNotAllowed,
    TimeNotAllowed,
    UnknownBasedOn,
)
from pricing_demo.domain.runs import (
    InvalidRunTransition,
    InvalidStepTransition,
    RunAlreadyFinished,
    RunNotFound,
)
from pricing_demo.domain.slots import SlotUnknown
from pricing_demo.domain.system_status import IncompleteSystemStatus, InvalidComponentStatus
from pricing_demo.domain.traveller_simulation import SimulationCheckFailed
from pricing_demo.domain.trip_quotes import (
    HubPairNotFound,
    MalformedPoint,
    NoPoint,
)
from pricing_demo.interface.http.schemas import (
    BlockingReasonResponse,
    FieldError,
    PricingRuleResultResource,
    ProblemDetails,
    RuleResultResource,
)

PROBLEM_MEDIA_TYPE = "application/problem+json"
PROBLEM_TYPE_BASE = "https://sum-project.eu/problems/"

logger = logging.getLogger(__name__)

# Starlette's HTTPException: FastAPI's own extends it, and the router raises it for a 404 or a
# 405. The interface imports only fastapi, which re-exports the class without declaring it.
StarletteHTTPException = fastapi.exceptions.StarletteHTTPException  # type: ignore[attr-defined]


@dataclass(frozen=True)
class Problem:
    status: int
    code: str
    title: str


INTERNAL_ERROR = Problem(500, "internal_error", "The server failed to handle the request")

# The one place where a domain error type gets its status and code. An error type is mapped
# on its own, never through its parent: a type without an entry is a server fault (500), and
# a test fails until each error the domain and the application declare has an entry here.
DOMAIN_PROBLEMS: Mapping[type[DomainError], Problem] = {
    InvalidComponentStatus: Problem(
        422, "invalid_component_status", "The component status is not valid"
    ),
    ComponentNotControllable: Problem(
        409, "component_not_controllable", "The component cannot be controlled"
    ),
    RunNotFound: Problem(404, "run_not_found", "The run does not exist"),
    RunAlreadyFinished: Problem(409, "run_finished", "The run has already finished"),
    # No route runs the simulation: the worker records the code as the step's failure.
    SimulationCheckFailed: Problem(
        500, "simulation_check_failed", "The traveller simulation broke its check"
    ),
    # No route lets a client ask for a transition the machine refuses: reaching one is a bug.
    InvalidRunTransition: INTERNAL_ERROR,
    InvalidStepTransition: INTERNAL_ERROR,
    IncompleteSystemStatus: INTERNAL_ERROR,
    InvalidProbeSet: INTERNAL_ERROR,
    # Raised by the worker's city data commands only; no route reaches them.
    BikeStationFetchFailed: INTERNAL_ERROR,
    StreetExtractNotFound: INTERNAL_ERROR,
    NoCityDataYet: INTERNAL_ERROR,
    SolveNotFound: INTERNAL_ERROR,
    SolveNotVerifiable: INTERNAL_ERROR,
    InvalidTimetable: INTERNAL_ERROR,
    InvalidStreetExtract: INTERNAL_ERROR,
    GtfsCopyChanged: INTERNAL_ERROR,
    DisjointAreas: INTERNAL_ERROR,
    BusShapeMatchingFailed: INTERNAL_ERROR,
    UnknownCityDataset: Problem(422, "unknown_city_dataset", "The city data set does not exist"),
    UnknownStartVersion: Problem(
        422, "unknown_start_version", "The version to start from does not exist"
    ),
    InvalidInstanceName: Problem(
        422, "invalid_instance_name", "The name cannot make an identifier"
    ),
    CityInstanceNameTaken: Problem(409, "name_taken", "The name is already used"),
    DraftExists: Problem(409, "draft_exists", "The instance already has a draft"),
    VersionSealed: Problem(409, "version_sealed", "The version is saved and cannot change"),
    PackageDefaultsMissing: Problem(
        409, "package_defaults_missing", "The package defaults are not known yet"
    ),
    InstanceVersionNotFound: Problem(
        404, "instance_version_not_found", "The instance version does not exist"
    ),
    VersionNotBuilt: Problem(409, "version_not_built", "The version has no stored build"),
    TripPlannerUnavailable: Problem(
        409, "trip_planner_unavailable", "The trip planner is not ready"
    ),
    DatesUnavailable: Problem(409, "dates_unavailable", "The service dates cannot be read"),
    TimetableMismatch: Problem(
        409, "timetable_mismatch", "The trip planner's graph is of another timetable"
    ),
    BikeFeedLive: Problem(409, "bike_feed_live", "The trip planner reads a live bike feed"),
    CityInstanceNotFound: Problem(
        404, "city_instance_not_found", "The city instance does not exist"
    ),
    OtherTimetableInGraphFolder: INTERNAL_ERROR,
    GraphBuildFailed: INTERNAL_ERROR,
    RuleBroken: Problem(409, "rule_broken", "The draft breaks a rule"),
    RunActive: Problem(409, "run_active", "The version has a queued or running run"),
    AlreadyBuilt: Problem(409, "already_built", "The version is already built"),
    PricingRuleBroken: Problem(409, "rule_broken", "The pricing draft breaks a rule"),
    AlreadyRun: Problem(409, "already_run", "The pricing version already has its day run"),
    NoDayRun: Problem(409, "no_day_run", "The pricing version has no ended day run"),
    DateNotServed: Problem(
        409, "date_not_served", "The trip planner does not serve the day run's date"
    ),
    SlotPriced: Problem(409, "slot_priced", "The slot is priced"),
    AllSlotsPriced: Problem(409, "all_slots_priced", "Every slot of the pricing version is priced"),
    GraphChanged: Problem(
        409, "graph_changed", "The trip planner's graph is not the one the day run used"
    ),
    NoResult: Problem(409, "no_result", "The pricing version has no result yet"),
    ResultNotFound: Problem(404, "no_result", "The pricing version has no result yet"),
    DifferentInstances: Problem(
        409, "different_instances", "The pricing versions belong to different instance versions"
    ),
    VersionCountOutOfRange: Problem(
        422, "version_count_out_of_range", "A comparison takes two to four pricing versions"
    ),
    NoPoint: Problem(422, "no_point", "A trip quote needs at least one point"),
    MalformedPoint: Problem(422, "malformed_point", "The point is not a latitude and longitude"),
    SlotUnknown: Problem(422, "slot_unknown", "The pricing version has no such slot"),
    DateNotSet: Problem(409, "date_not_set", "The pricing version's day has no date"),
    NotOnePeriodShape: Problem(
        409,
        "not_one_period_shape",
        "The pricing version is not a sealed day of one slot at its data set's routing moment",
    ),
    TimeNotAllowed: Problem(
        422, "time_not_allowed", "The time is not on the 15-min grid of the day"
    ),
    EveryNotAllowed: Problem(422, "every_not_allowed", "The step between two slots is not allowed"),
    ToNotAfterFrom: Problem(422, "to_not_after_from", "To is not after From"),
    SlotNotOnGrid: Problem(422, "slot_not_on_grid", "The time is not a slot of the day's grid"),
    LevelNotAllowed: Problem(422, "level_not_allowed", "The demand level is not allowed"),
    StockRuleNotAllowed: Problem(
        422, "stock_rule_not_allowed", "The stock rule is not seeded or chained-stock"
    ),
    StockScaleNotAllowed: Problem(
        422, "stock_scale_not_allowed", "The stock scale is not a number from 1 to 2"
    ),
    DateNotOffered: Problem(422, "date_not_offered", "The date is not among the dates offered"),
    HubPairNotFound: Problem(404, "hub_pair_not_found", "The instance has no such hub pair"),
    IsShowcase: Problem(409, "is_showcase", "The pricing version is the showcase"),
    NoShowcase: Problem(404, "no_showcase", "No pricing version is the showcase"),
    SimulationCurrent: Problem(
        409, "simulation_current", "The version is already simulated with the current rule"
    ),
    PricingVersionNotFound: Problem(
        404, "pricing_version_not_found", "The pricing version does not exist"
    ),
    InstanceNotBuilt: Problem(
        409, "instance_not_built", "The instance version has no successful build"
    ),
    UnknownBasedOn: Problem(
        422, "unknown_based_on", "The pricing version to copy does not exist on this version"
    ),
    HasPricingVersions: Problem(
        409, "has_pricing_versions", "The version has pricing versions that go with it"
    ),
    ComponentUnavailable: Problem(
        503, "component_unavailable", "A component the action needs is not available"
    ),
    PlaySetRefused: Problem(422, "play_set_refused", "The Play set is refused"),
    PlaySetNotFound: Problem(404, "play_set_not_found", "There is no such Play set"),
    PlayBundleRefused: Problem(422, "play_bundle_refused", "The Play bundle is refused"),
    NoTuesdayOffered: Problem(409, "no_tuesday_offered", "No Tuesday is among the dates offered"),
    PlayBuildFailed: Problem(
        409, "play_build_failed", "The build of the Play set's instance version failed"
    ),
    NoWorkerRunning: Problem(503, "play_no_worker_running", "No worker is running"),
    FlatKeysDiffer: Problem(
        422, "play_flat_keys_differ", "Days that share a flat day have different flat keys"
    ),
    NoTravellerPair: Problem(
        422, "play_no_traveller_pair", "No hub pair qualifies as the traveller's pair"
    ),
    PlayDayNotStored: Problem(
        422, "play_day_not_stored", "A day of the Play set has no finished stored version"
    ),
    PlaySlotNotReadable: Problem(
        422, "play_slot_not_readable", "A stored slot of the Play set cannot be exported"
    ),
    PlayRunsReportMissing: Problem(
        422, "play_runs_report_missing", "The Play set's runs.json is missing or incomplete"
    ),
    PlayInstanceNotBuilt: Problem(
        422, "play_instance_not_built", "The Play set has no built instance version"
    ),
    InstanceKeysDiffer: Problem(
        422, "play_instance_keys_differ", "Days of the Play set were priced on different instances"
    ),
    TripKeyNotUnique: Problem(
        422, "play_trip_key_not_unique", "Two bike + PT options of a pair make the same trip"
    ),
    # Only after every retry of the use case found the draft edited again meanwhile.
    DraftChanged: INTERNAL_ERROR,
    # Raised by the fake pricing model when a test names a code the domain does not have; the
    # test-control request refuses such a code before it gets there.
    UnknownFailureCode: INTERNAL_ERROR,
}


def problem_response(
    problem: Problem,
    detail: str,
    errors: list[FieldError] | None = None,
    headers: Mapping[str, str] | None = None,
    draft_id: str | None = None,
    failures: list[RuleResultResource] | None = None,
    reasons: list[BlockingReasonResponse] | None = None,
    run_id: str | None = None,
    pricing_version_ids: list[str] | None = None,
    pricing_failures: list[PricingRuleResultResource] | None = None,
) -> JSONResponse:
    body = ProblemDetails(
        type=PROBLEM_TYPE_BASE + problem.code.replace("_", "-"),
        title=problem.title,
        status=problem.status,
        detail=detail,
        code=problem.code,
        errors=errors,
        draft_id=draft_id,
        failures=failures,
        reasons=reasons,
        pricing_failures=pricing_failures,
        run_id=run_id,
        pricing_version_ids=pricing_version_ids,
    )
    return JSONResponse(
        status_code=problem.status,
        content=body.model_dump(mode="json", exclude_none=True),
        media_type=PROBLEM_MEDIA_TYPE,
        headers=dict(headers) if headers else None,
    )


def _domain_error(request: Request, error: Exception) -> JSONResponse:
    assert isinstance(error, DomainError)
    problem = DOMAIN_PROBLEMS.get(type(error))
    # A mapped 503 is an answer to the client, not a fault: only the unmapped and the
    # explicitly internal errors are logged and hidden.
    if problem is None or problem is INTERNAL_ERROR:
        return _unexpected_error(request, error)
    return problem_response(
        problem,
        str(error),
        draft_id=error.draft_id if isinstance(error, DraftExists) else None,
        failures=[RuleResultResource.from_domain(item) for item in error.failures]
        if isinstance(error, RuleBroken)
        else None,
        reasons=[BlockingReasonResponse.from_domain(item) for item in error.reasons]
        if isinstance(error, ComponentUnavailable)
        else None,
        pricing_failures=[PricingRuleResultResource.from_domain(item) for item in error.failures]
        if isinstance(error, PricingRuleBroken)
        else None,
        run_id=error.run_id if isinstance(error, RunActive) else None,
        pricing_version_ids=list(error.pricing_version_ids)
        if isinstance(error, HasPricingVersions)
        else None,
    )


def _validation_error(_: Request, error: Exception) -> JSONResponse:
    assert isinstance(error, RequestValidationError)
    errors = [_field_error(item["loc"], item["msg"]) for item in error.errors()]
    return problem_response(
        Problem(422, "validation_failed", "The request is not valid"),
        f"{len(errors)} field(s) failed validation.",
        errors,
    )


def _field_error(location: tuple[str | int, ...], message: str) -> FieldError:
    # The first part of a location says where the value came from (body, query, path).
    parts = location[1:] or location
    return FieldError(field=".".join(str(part) for part in parts), message=message)


def _http_error(request: Request, error: Exception) -> JSONResponse:
    assert isinstance(error, StarletteHTTPException)
    status = error.status_code
    if status == HTTPStatus.INTERNAL_SERVER_ERROR:
        return _unexpected_error(request, error)
    if status == HTTPStatus.NOT_FOUND:
        return problem_response(
            Problem(404, "not_found", "The resource does not exist"),
            f"{request.method} {request.url.path} matches no resource.",
            headers=error.headers,
        )
    if status == HTTPStatus.METHOD_NOT_ALLOWED:
        return problem_response(
            Problem(405, "method_not_allowed", "The method is not allowed on this resource"),
            f"{request.method} is not allowed on {request.url.path}.",
            headers=error.headers,
        )
    phrase = _phrase(status)
    problem = Problem(status, re.sub(r"[^a-z0-9]+", "_", phrase.lower()).strip("_"), phrase)
    if status >= 500:
        _log(request, error)
        detail = "The server could not complete the request; it was logged on the server."
    else:
        detail = error.detail
    return problem_response(problem, detail, headers=error.headers)


def _phrase(status: int) -> str:
    try:
        return HTTPStatus(status).phrase
    except ValueError:
        return "Error"


def _log(request: Request, error: Exception) -> None:
    logger.error("Unhandled error on %s %s", request.method, request.url.path, exc_info=error)


def _unexpected_error(request: Request, error: Exception) -> JSONResponse:
    _log(request, error)
    return problem_response(
        INTERNAL_ERROR,
        "An unexpected error occurred; it was logged on the server.",
    )


def register_problem_handlers(app: FastAPI) -> None:
    app.add_exception_handler(DomainError, _domain_error)
    app.add_exception_handler(RequestValidationError, _validation_error)
    app.add_exception_handler(StarletteHTTPException, _http_error)
    app.add_exception_handler(Exception, _unexpected_error)
