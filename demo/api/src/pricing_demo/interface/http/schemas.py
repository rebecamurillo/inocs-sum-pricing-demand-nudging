from collections.abc import Mapping
from datetime import date, datetime, time
from typing import Annotated, Any, Literal, NotRequired, TypedDict, cast

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StrictInt,
    field_validator,
    model_serializer,
)

from pricing_demo.application.instance_version_view import BaselineView, InstanceVersionView
from pricing_demo.application.pricing_version_view import PricingVersionView
from pricing_demo.application.run_view import RunView
from pricing_demo.application.use_cases.compare_pricing_versions import (
    Comparison,
    VersionAtSlot,
)
from pricing_demo.application.use_cases.get_day import DaySlot, DayView
from pricing_demo.application.use_cases.get_pricing_result import (
    GoalComparison,
    PricingResult,
    Provenance,
    SimulationResult,
    StoredSimulationFigures,
)
from pricing_demo.application.use_cases.get_showcase import ShowcasePoint, ShowcaseView
from pricing_demo.application.use_cases.list_city_instances import InstanceMenuEntry
from pricing_demo.application.use_cases.list_hub_pair_results import HubPairResult, OptionResult
from pricing_demo.application.use_cases.list_hub_pair_slot_prices import (
    HubPairSlotPrices,
    HubRef,
    PairSlotPrices,
)
from pricing_demo.application.use_cases.list_hub_results import HubResult
from pricing_demo.application.use_cases.list_pricing_version_simulations import (
    VersionSimulation,
)
from pricing_demo.application.use_cases.list_pricing_version_slots import VersionSlots
from pricing_demo.application.use_cases.list_route_options import (
    RouteOptionLeg,
    RouteOptions,
    RouteOptionView,
)
from pricing_demo.application.use_cases.list_service_dates import ServiceDates
from pricing_demo.application.use_cases.quote_trip import (
    QuotedHub,
    QuotedPoint,
    TripQuote,
)
from pricing_demo.application.use_cases.quote_trip_day import TripDayQuote
from pricing_demo.domain.build_plan import BUILD_STEPS, SLOT_STEPS, BuildPlan, Cause, PlannedStep
from pricing_demo.domain.city_datasets import CityDataset
from pricing_demo.domain.city_instances import (
    PARAMETER_NAMES,
    Number,
    ParameterChange,
)
from pricing_demo.domain.comparison import (
    ComparisonGroup,
    ComparisonRow,
    DayLinePoint,
    FlatReference,
    HubDifference,
    PairDifference,
    goal_numbers,
)
from pricing_demo.domain.compute_time import ComputeCell, ComputeRow, ComputeTime
from pricing_demo.domain.day_figures import (
    DayComparison,
    DayFigures,
    DayHighest,
    DayLowest,
    DayModalSplit,
    DayNumber,
    DaySlotState,
    FloorGroup,
    SlotFigures,
)
from pricing_demo.domain.day_runs import (
    SlotFailure,
    SlotStateName,
    slot_counts,
    slot_failure,
    slot_state,
)
from pricing_demo.domain.failure_codes import FAILURE_CODES
from pricing_demo.domain.instance_rules import RuleResult, RuleValue
from pricing_demo.domain.numbers import Number as DomainNumber
from pricing_demo.domain.numbers import OptionalNumber
from pricing_demo.domain.place_names import PlaceLine
from pricing_demo.domain.pricing_rules import PricingRuleResult
from pricing_demo.domain.pricing_versions import GOAL_NAMES, INTERMODAL_FARE, VersionDay
from pricing_demo.domain.read_model import (
    HubPairRow,
    HubRow,
    RouteFailure,
    RoutePairRow,
    RoutesSummary,
    StationRow,
)
from pricing_demo.domain.runner_liveness import Runner
from pricing_demo.domain.runs import (
    STEP_NUMBERS,
    Run,
    RunFailure,
    RunKind,
    RunScope,
    RunState,
    RunStep,
    StepName,
    StepState,
    SubjectType,
)
from pricing_demo.domain.slot_summary import FloorOption, SlotOption, SlotSummary
from pricing_demo.domain.slots import ResolvedSlot, slot_time
from pricing_demo.domain.system_status import (
    BlockingReason,
    ComponentName,
    ComponentState,
    ComponentStatus,
    SystemStatus,
    Verdict,
)
from pricing_demo.domain.traveller_simulation import SimulationRule
from pricing_demo.domain.trip_quotes import QuotedLeg, QuotedOption


class ComponentStatusResponse(BaseModel):
    name: ComponentName
    state: ComponentState
    reason: str | None

    @classmethod
    def from_domain(cls, status: ComponentStatus) -> "ComponentStatusResponse":
        return cls(name=status.name, state=status.state, reason=status.reason)


class BlockingReasonResponse(BaseModel):
    """The component that blocks an action, with that component's own reason."""

    component: ComponentName
    reason: str

    @classmethod
    def from_domain(cls, blocking: BlockingReason) -> "BlockingReasonResponse":
        return cls(component=blocking.component, reason=blocking.reason)


class VerdictResponse(BaseModel):
    allowed: bool
    reasons: list[BlockingReasonResponse]

    @classmethod
    def from_domain(cls, verdict: Verdict) -> "VerdictResponse":
        return cls(
            allowed=verdict.allowed,
            reasons=[BlockingReasonResponse.from_domain(item) for item in verdict.reasons],
        )


class SimulationRuleResource(BaseModel):
    """A traveller simulation rule: its id, its version and its parameters."""

    id: str
    version: int
    parameters: dict[str, float]

    @classmethod
    def from_domain(cls, rule: SimulationRule) -> "SimulationRuleResource":
        return cls(id=rule.id, version=rule.version, parameters=dict(rule.parameters))


class SystemStatusResponse(BaseModel):
    components: list[ComponentStatusResponse]
    can_build_instances: VerdictResponse
    can_run_pricing: VerdictResponse
    can_simulate: VerdictResponse
    simulation_rule: SimulationRuleResource | None = Field(
        description="The traveller simulation rule of the worker with the latest live "
        "heartbeat; null when no worker is live."
    )

    @classmethod
    def from_domain(cls, status: SystemStatus) -> "SystemStatusResponse":
        return cls(
            components=[ComponentStatusResponse.from_domain(item) for item in status.components],
            can_build_instances=VerdictResponse.from_domain(status.can_build_instances),
            can_run_pricing=VerdictResponse.from_domain(status.can_run_pricing),
            can_simulate=VerdictResponse.from_domain(status.can_simulate),
            simulation_rule=None
            if status.simulation_rule is None
            else SimulationRuleResource.from_domain(status.simulation_rule),
        )


class FieldError(BaseModel):
    field: str
    message: str


class ComponentAnswerRequest(BaseModel):
    state: ComponentState
    reason: str | None = None


PLAYED_STEPS = (*BUILD_STEPS, *SLOT_STEPS, StepName.PRICING_MODEL)


def _a_failable_step[T: StepName | None](value: T) -> T:
    """The fake pricing model fails the build steps, the slot steps and the pricing model
    step; it does not fail the traveller simulation, which runs in the worker's own domain
    code: another step would be accepted and never acted on, so a test naming it would
    silently run the happy path."""
    if value is not None and value not in PLAYED_STEPS:
        raise ValueError(f"must be one of {', '.join(item.value for item in PLAYED_STEPS)}")
    return value


HOLDABLE_STEPS = (*PLAYED_STEPS, StepName.TRAVELLER_SIMULATION)


def _a_holdable_step[T: StepName | None](value: T) -> T:
    """A hold applies to the played steps and to the traveller simulation, whose executor the
    worker wraps in fake mode only; the hold is the one thing a test may do to step 5b."""
    if value is not None and value not in HOLDABLE_STEPS:
        raise ValueError(f"must be one of {', '.join(item.value for item in HOLDABLE_STEPS)}")
    return value


SLOT_TIME_PATTERN = r"^([01][0-9]|2[0-3])[0-5][0-9]$"


class FailAt(BaseModel):
    step: StepName
    code: str
    # The `HHMM` of the one slot whose step fails; null fails the step of every slot.
    slot: str | None = Field(default=None, pattern=SLOT_TIME_PATTERN)

    _step_is_one_the_fake_fails = field_validator("step")(_a_failable_step)

    @field_validator("code")
    @classmethod
    def _is_a_failure_code(cls, value: str) -> str:
        if value not in FAILURE_CODES:
            raise ValueError(f"must be one of {', '.join(FAILURE_CODES)}")
        return value


class FakeRouteFailure(BaseModel):
    """One failed trip-planner query of the fake city: the pair, the query, how it failed."""

    origin_hub: str
    destination_hub: str
    query: Literal["pt_bike", "car"]
    kind: Literal["technical", "no_route"]
    message: str


class StagedSimulationRule(BaseModel):
    """The placeholder rule the worker uses, staged for a re-simulation scenario: a version
    (at least 2: version 1 is the rule's default, and a staged version 1 with other weights
    would replace its links and leave its simulations unlinked) and the two weights."""

    version: int = Field(ge=2)
    price_weight: float = Field(ge=0, le=1)
    time_weight: float = Field(ge=0, le=1)


class PricingModelSettings(BaseModel):
    """What the fake pricing model does: fail a step with a code, hold a step until it is
    released (in every slot, or in the one slot `fail_at.slot` or `hold_slot` names), pace
    the routes step, fail trip-planner queries at named pairs, and record a licence kind on
    its solves; and the rule the worker simulates travellers with. The
    defaults are no failure, no hold, no pace, no failed query, a full licence and
    `balanced-score` version 1 with equal weights."""

    fail_at: FailAt | None = None
    hold_at: StepName | None = None
    # The `HHMM` of the one slot whose `hold_at` step is held; null holds it in every slot.
    hold_slot: str | None = Field(default=None, pattern=SLOT_TIME_PATTERN)
    routes_pace_ms: int = Field(default=0, ge=0)
    route_failures: list[FakeRouteFailure] = Field(default_factory=list)
    licence_kind: Literal["full", "limited"] | None = None
    simulation_rule: StagedSimulationRule | None = None

    _hold_is_a_holdable_step = field_validator("hold_at")(_a_holdable_step)


class TripPlannerGraphSettings(BaseModel):
    """What the fake trip planner's graph reports: the bike feed its router config reads and
    whether its timetable is the data set's. The defaults are the frozen feed and the matching
    timetable."""

    model_config = ConfigDict(extra="forbid")

    bike_feed: Literal["frozen", "live"] = "frozen"
    timetable: Literal["matching", "other"] = "matching"


class RunSubject(BaseModel):
    type: SubjectType
    id: str


class RunnerResource(BaseModel):
    """Whether the process that should work on the run reported within the last 30 s."""

    alive: bool
    last_heartbeat_at: datetime | None

    @classmethod
    def from_domain(cls, runner: Runner) -> "RunnerResource":
        return cls(alive=runner.alive, last_heartbeat_at=runner.last_heartbeat_at)


class StepProgress(BaseModel):
    done: int
    total: int


class RunStepResource(BaseModel):
    step: StepName
    number: int
    period: str | None = Field(description="The id of the step's slot; null for a build step.")
    slot: str | None = Field(description="The `HHMM` of the step's slot; null for a build step.")
    state: StepState
    started_at: datetime | None
    finished_at: datetime | None
    counts: dict[str, Any]
    progress: StepProgress | None
    last_duration_s: float | None  # the pricing model step of a pricing run; else null
    reason: str | None
    failure_code: str | None = Field(
        description="The failed step's own code; null on every other step."
    )

    @classmethod
    def from_domain(cls, step: RunStep, last_duration_s: float | None = None) -> "RunStepResource":
        has_progress = step.progress_done is not None and step.progress_total is not None
        return cls(
            step=step.step,
            number=STEP_NUMBERS[step.step],
            period=step.slot,
            slot=slot_time(step.slot) if step.slot is not None else None,
            state=step.state,
            started_at=step.started_at,
            finished_at=step.finished_at,
            counts=dict(step.counts),
            progress=StepProgress(done=step.progress_done, total=step.progress_total)
            if has_progress
            else None,
            last_duration_s=last_duration_s,
            reason=step.reason,
            failure_code=step.failure_code,
        )


class RunFailureResource(BaseModel):
    step: str | None
    code: str
    reason: str

    @classmethod
    def from_domain(cls, failure: RunFailure) -> "RunFailureResource":
        return cls(step=failure.step, code=failure.code, reason=failure.reason)


class RunSlotFailureResource(BaseModel):
    """Why a slot failed, read from its failed step; never stored on the slot."""

    step: str
    code: str = Field(
        description="The slot code: `trip_planner_failures`, `solver_no_solution`, `stopped`, "
        "`date_not_served`, `graph_changed`, `baseline_missing` or `previous_slot_missing`."
    )
    reason: str
    hub_pairs: int | None = Field(
        description="The number of hub pairs the reason names (`trip_planner_failures`, "
        "`baseline_missing`); null otherwise."
    )

    @classmethod
    def from_domain(cls, failure: SlotFailure) -> "RunSlotFailureResource":
        return cls(
            step=failure.step,
            code=failure.code,
            reason=failure.reason,
            hub_pairs=failure.hub_pairs,
        )


class RunSlotCountsResource(BaseModel):
    done: int
    failed: int
    total: int


class RunSlotResource(BaseModel):
    """One slot of a pricing or simulation run, read from the steps the run planned for it."""

    slot: str = Field(description="The slot's `HHMM`.")
    state: SlotStateName
    current_step: StepName | None = Field(
        description="The step the slot is in while it is running; null in every other state."
    )
    started_at: datetime | None
    finished_at: datetime | None
    failure: RunSlotFailureResource | None


def _slots_of(run: Run) -> list[RunSlotResource]:
    """The run's slots in slot order, each with the state `slot_state` reads from its steps."""
    grouped: dict[str, list[RunStep]] = {}
    for item in sorted(run.steps, key=lambda step: step.position):
        if item.slot is not None:
            grouped.setdefault(item.slot, []).append(item)
    found = []
    for slot, steps in sorted(grouped.items(), key=lambda entry: slot_time(entry[0])):
        state = slot_state(steps, run.state)
        found.append(
            RunSlotResource(
                slot=slot_time(slot),
                state=state.state,
                current_step=state.current_step,
                started_at=next((s.started_at for s in steps if s.started_at), None),
                finished_at=steps[-1].finished_at,
                failure=_slot_failure_of(steps, run),
            )
        )
    return found


def _slot_failure_of(steps: list[RunStep], run: Run) -> RunSlotFailureResource | None:
    found = slot_failure(steps, run.state, run.failure)
    return RunSlotFailureResource.from_domain(found) if found is not None else None


class RunResource(BaseModel):
    id: str
    kind: RunKind
    subject: RunSubject
    state: RunState
    attempt: int
    queued_at: datetime
    started_at: datetime | None
    finished_at: datetime | None
    server_time: datetime
    queue_position: int | None
    runner: RunnerResource
    steps: list[RunStepResource]
    failure: RunFailureResource | None
    failure_pct: float | None = Field(
        description="Share of failed trip-planner queries; null on every run that is not a build."
    )
    scope: RunScope | None = Field(
        description=(
            "`day` or `slot` for a pricing or simulation run, `slots` for a pricing run of "
            "the slots not priced of an ended day; null for a build."
        )
    )
    slot: str | None = Field(description="The `HHMM` of the slot of a run whose scope is `slot`.")
    slots: list[RunSlotResource] = Field(
        description="One entry per slot of the run, in slot order; empty for a build."
    )
    slot_counts: RunSlotCountsResource | None = Field(
        description="How many of the run's slots are done and failed, read from its steps; "
        "null for a build.",
    )

    @classmethod
    def from_view(cls, view: RunView) -> "RunResource":
        run = view.run
        return cls(
            id=run.id,
            kind=run.kind,
            subject=RunSubject(type=run.subject.type, id=run.subject.id),
            state=run.state,
            attempt=run.attempt,
            queued_at=run.queued_at,
            started_at=run.started_at,
            finished_at=run.finished_at,
            server_time=view.server_time,
            queue_position=view.queue_position,
            runner=RunnerResource.from_domain(view.runner),
            steps=[
                RunStepResource.from_domain(item, view.step_durations.get(item.step))
                for item in run.steps
            ],
            failure=RunFailureResource.from_domain(run.failure) if run.failure else None,
            failure_pct=run.failure_pct if run.kind is RunKind.BUILD else None,
            scope=run.scope,
            slot=slot_time(run.slot) if run.slot is not None else None,
            slots=[] if run.kind is RunKind.BUILD else _slots_of(run),
            slot_counts=None if run.kind is RunKind.BUILD else _slot_counts_of(run),
        )


def _slot_counts_of(run: Run) -> RunSlotCountsResource:
    counts = slot_counts(run)
    return RunSlotCountsResource(done=counts.done, failed=counts.failed, total=counts.total)


class RunList(BaseModel):
    items: list[RunResource]


class PolygonResource(BaseModel):
    """A GeoJSON polygon: one closed ring of [longitude, latitude] positions."""

    type: Literal["Polygon"]
    coordinates: list[list[list[float]]]


class PresetResource(BaseModel):
    centre_lat: float
    centre_lon: float
    radius_m: int


class RoutingMomentResource(BaseModel):
    date: date
    time: time
    arrive_by: bool
    provisional: bool


class CityDatasetResource(BaseModel):
    id: str
    name: str
    gtfs_valid_from: date
    gtfs_valid_to: date
    gtfs_timezone: str
    gbfs_fetched_at: datetime
    available_area: PolygonResource
    preset: PresetResource
    routing_moment: RoutingMomentResource
    bus_shapes: Literal["generated", "none"]
    bus_shapes_reason: str | None
    shape_tool_image: str | None

    @classmethod
    def from_domain(cls, dataset: CityDataset) -> "CityDatasetResource":
        moment = dataset.routing_moment
        preset = dataset.preset
        return cls(
            id=dataset.id,
            name=dataset.name,
            gtfs_valid_from=dataset.gtfs.valid_from,
            gtfs_valid_to=dataset.gtfs.valid_to,
            gtfs_timezone=dataset.gtfs.timezone,
            gbfs_fetched_at=dataset.gbfs.fetched_at,
            available_area=PolygonResource.model_validate(
                dataset.available_area.to_geojson_polygon()
            ),
            preset=PresetResource(
                centre_lat=preset.centre_lat,
                centre_lon=preset.centre_lon,
                radius_m=preset.radius_m,
            ),
            routing_moment=RoutingMomentResource(
                date=moment.date,
                time=moment.time,
                arrive_by=moment.arrive_by,
                provisional=moment.provisional,
            ),
            bus_shapes=dataset.bus_shapes.status,
            bus_shapes_reason=dataset.bus_shapes.reason,
            shape_tool_image=dataset.bus_shapes.tool_image,
        )


class CityDatasetList(BaseModel):
    items: list[CityDatasetResource]


class CreatedCityDataset(BaseModel):
    """What the e2e suite gets back from inserting a fake city data set."""

    id: str


class ServiceWindowResponse(BaseModel):
    """The first and last day the trip planner keeps services for."""

    start: date
    end: date


class ServiceDatesResponse(BaseModel):
    """The dates a day may be priced on: the data set's service dates within the trip
    planner's service window, sorted."""

    dates: list[date]
    window: ServiceWindowResponse

    @classmethod
    def from_domain(cls, found: ServiceDates) -> "ServiceDatesResponse":
        return cls(
            dates=list(found.dates),
            window=ServiceWindowResponse(start=found.window.start, end=found.window.end),
        )


class PackageDefaultsStart(BaseModel):
    kind: Literal["package_defaults"]


class CopyStart(BaseModel):
    kind: Literal["copy"]
    instance_version_id: str


class CreateCityInstanceRequest(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    dataset_id: str
    start_from: Annotated[PackageDefaultsStart | CopyStart, Field(discriminator="kind")]


class CreateInstanceVersionRequest(BaseModel):
    based_on_id: str


# A JSON number: a string or a boolean is refused, and so are NaN and infinity. An integer
# is held to what a double stores exactly (the columns are doubles), so it is kept as sent.
EXACT_INTEGER = 2**53
ParameterNumber = (
    Annotated[StrictInt, Field(ge=-EXACT_INTEGER, le=EXACT_INTEGER)]
    | Annotated[float, Field(strict=True, allow_inf_nan=False)]
)


# Every field is optional, yet `null` is not a number: the default is never read, because
# `changes()` looks at the fields the request set, and a default factory keeps it out of the
# contract.
_UNSET: Any = Field(default_factory=float)


class InstanceVersionPatch(BaseModel):
    """Any subset of the parameters. A value is stored as sent: a rule it breaks is reported
    in the answer, never corrected."""

    model_config = ConfigDict(extra="forbid")

    center_lat: ParameterNumber = _UNSET
    center_lon: ParameterNumber = _UNSET
    radius_m: ParameterNumber = _UNSET
    clustering_threshold_m: ParameterNumber = _UNSET
    clustering_buffer_m: ParameterNumber = _UNSET
    min_od_distance_m: ParameterNumber = _UNSET
    seed: ParameterNumber = _UNSET
    fixed_capacity: ParameterNumber = _UNSET
    min_demand: ParameterNumber = _UNSET
    max_demand: ParameterNumber = _UNSET
    min_inventory_pct: ParameterNumber = _UNSET
    max_inventory_pct: ParameterNumber = _UNSET
    min_park_time_min: ParameterNumber = _UNSET
    max_park_time_min: ParameterNumber = _UNSET

    def changes(self) -> dict[str, Number]:
        return {name: getattr(self, name) for name in self.model_fields_set}


assert set(InstanceVersionPatch.model_fields) == set(PARAMETER_NAMES)


class InstanceParametersResource(BaseModel):
    center_lat: float
    center_lon: float
    radius_m: float
    clustering_threshold_m: float
    clustering_buffer_m: float
    min_od_distance_m: float
    seed: float
    fixed_capacity: float
    min_demand: float
    max_demand: float
    min_inventory_pct: float
    max_inventory_pct: float
    min_park_time_min: float
    max_park_time_min: float


class RuleValueResource(BaseModel):
    name: str
    value: float | str
    unit: str | None

    @classmethod
    def from_domain(cls, value: RuleValue) -> "RuleValueResource":
        return cls(name=value.name, value=value.value, unit=value.unit)


class RuleResultResource(BaseModel):
    rule: str
    passed: bool
    values: list[RuleValueResource] = Field(
        min_length=2, max_length=2, description="The two values the rule compares."
    )

    @classmethod
    def from_domain(cls, result: RuleResult) -> "RuleResultResource":
        return cls(
            rule=result.rule,
            passed=result.passed,
            values=[RuleValueResource.from_domain(item) for item in result.values],
        )


class PricingRuleResultResource(BaseModel):
    rule: str
    passed: bool
    field: str = Field(description="The goal the rule checks.")
    value: float
    message: str = Field(description="Names the value, as a failure reads on the form.")

    @classmethod
    def from_domain(cls, result: PricingRuleResult) -> "PricingRuleResultResource":
        return cls(
            rule=result.rule,
            passed=result.passed,
            field=result.field,
            value=result.value,
            message=result.message,
        )


class ProblemDetails(BaseModel):
    """An error, as a problem document (RFC 9457)."""

    type: str
    title: str
    status: int
    detail: str
    code: str
    errors: list[FieldError] | None = None
    draft_id: str | None = Field(
        default=None, description="The existing draft, on a draft_exists conflict."
    )
    failures: list[RuleResultResource] | None = Field(
        default=None, description="The rules the draft breaks, on a rule_broken conflict."
    )
    reasons: list[BlockingReasonResponse] | None = Field(
        default=None,
        description="The components that block the action, on a component_unavailable answer.",
    )
    pricing_failures: list[PricingRuleResultResource] | None = Field(
        default=None,
        description="The rules the pricing draft breaks, each with its goal and value, on a "
        "rule_broken conflict of a pricing version.",
    )
    run_id: str | None = Field(
        default=None, description="The queued or running run, on a run_active conflict."
    )
    pricing_version_ids: list[str] | None = Field(
        default=None,
        description="The pricing versions that block a deletion, in letter order, on a "
        "has_pricing_versions conflict.",
    )


class ParameterChangeResource(BaseModel):
    parameter: str
    before: float
    after: float

    @classmethod
    def from_domain(cls, change: ParameterChange) -> "ParameterChangeResource":
        return cls(parameter=change.parameter, before=change.before, after=change.after)


class CauseResource(BaseModel):
    kind: Literal["parameter", "city_data", "package", "trip_planner_graph"]
    parameters: list[str] = Field(description="The parameter names, for a `parameter` cause.")

    @classmethod
    def from_domain(cls, cause: Cause) -> "CauseResource":
        return cls(kind=cause.kind, parameters=list(cause.parameters))


class PlannedStepResource(BaseModel):
    step: StepName
    number: int
    period_id: str | None
    input_key: str | None = Field(
        description="Null while the package fingerprint or the trip planner's graph manifest is "
        "unknown."
    )
    action: Literal["kept", "rebuilt"]
    causes: list[CauseResource] = Field(
        description="Why the key differs from the same step of `based_on_id`; empty when the "
        "version is based on none."
    )
    last_duration_s: float | None = Field(
        description="Seconds the same step last took on the same data set and radius."
    )

    @classmethod
    def from_domain(cls, planned: PlannedStep) -> "PlannedStepResource":
        return cls(
            step=planned.step,
            number=STEP_NUMBERS[planned.step],
            period_id=planned.period_id,
            input_key=planned.input_key,
            action=planned.action,
            causes=[CauseResource.from_domain(item) for item in planned.causes],
            last_duration_s=planned.last_duration_s,
        )


class BuildPlanResource(BaseModel):
    steps: list[PlannedStepResource]
    build_verdict: VerdictResponse = Field(
        description="Whether this plan can be built now, and what blocks it."
    )

    @classmethod
    def from_domain(cls, plan: BuildPlan, verdict: Verdict) -> "BuildPlanResource":
        return cls(
            steps=[PlannedStepResource.from_domain(item) for item in plan.steps],
            build_verdict=VerdictResponse.from_domain(verdict),
        )


# A field named `date` hides the type inside its class body.
OptionalDate = date | None


class PricingVersionOriginRequest(BaseModel):
    """The origin the e2e suite gives a seeded version (test control only)."""

    origin: Literal["one_period"]


class SlotSelection(BaseModel):
    """The slot an answer is about, and how the request's `?period=` selected it."""

    slot: str = Field(description="The slot's time, `HHMM`.")
    date: OptionalDate = Field(description="The pricing version's date; null when it has none.")
    slot_defaulted: bool = Field(
        description="True when no slot was asked and the first slot with a result was chosen."
    )
    slot_not_priced: str | None = Field(
        description="The `HHMM` asked when that slot has no result and the first slot with a "
        "result was chosen instead; null otherwise."
    )
    slot_resolved_from_legacy: bool = Field(
        description="True when the slot was asked by the period id or key of before days."
    )


def slot_selection(slot: ResolvedSlot, day: date | None) -> dict[str, Any]:
    return {
        "slot": slot.time,
        "date": day,
        "slot_defaulted": slot.defaulted,
        "slot_not_priced": slot.not_priced,
        "slot_resolved_from_legacy": slot.resolved_from_legacy,
    }


class NumberResource(BaseModel):
    """A number with its unit and where it comes from."""

    value: float
    unit: str
    source: Literal["model", "package_summary", "input", "trip_planner", "derived", "simulation"]
    group: Literal["headline", "advanced"]

    @classmethod
    def from_domain(cls, number: DomainNumber) -> "NumberResource":
        return cls(value=number.value, unit=number.unit, source=number.source, group=number.group)


class OptionalNumberResource(BaseModel):
    """A number that may be absent, with the unit and the source it has when present: a mean
    over no ride or a price with no offered option is null, never 0."""

    value: float | None
    unit: str
    source: Literal["model", "package_summary", "input", "trip_planner", "derived", "simulation"]
    group: Literal["headline", "advanced"]

    @classmethod
    def from_domain(cls, number: OptionalNumber) -> "OptionalNumberResource":
        return cls(value=number.value, unit=number.unit, source=number.source, group=number.group)


class DayNumberResource(BaseModel):
    """A day figure, computed by the demonstrator from `runs` independent runs (the slots in
    the figure); null when no slot in it has the value."""

    value: float | None
    unit: str
    source: Literal["model", "package_summary", "input", "trip_planner", "derived", "simulation"]
    group: Literal["headline", "advanced"]
    runs: int = Field(description="n: the number of priced slots in the figure.")

    @classmethod
    def from_domain(cls, number: DayNumber) -> "DayNumberResource":
        return cls(
            value=number.value,
            unit=number.unit,
            source=number.source,
            group=number.group,
            runs=number.runs,
        )


class InstanceCountsJson(TypedDict):
    """The JSON of `InstanceCounts`: a count the version does not have is left out."""

    stops: "NumberResource"
    bike_stations: "NumberResource"
    hubs: "NumberResource"
    hub_pairs_with_routes: NotRequired["NumberResource"]
    travellers: NotRequired["NumberResource"]


class InstanceCounts(BaseModel):
    """The headline counts of a built version. `hub_pairs_with_routes` and `travellers` are
    present only for a version built before the day runs, whose build had a routes and a
    travellers step; a version's routes and travellers now belong to each slot."""

    stops: NumberResource
    bike_stations: NumberResource
    hubs: NumberResource
    hub_pairs_with_routes: NumberResource | None = None
    travellers: NumberResource | None = None

    @model_serializer(mode="plain")
    def _leave_out_absent_counts(self) -> InstanceCountsJson:
        return cast(
            InstanceCountsJson,
            {
                name: value
                for name in type(self).model_fields
                if (value := getattr(self, name)) is not None
            },
        )


class RoutesSummaryResource(BaseModel):
    """What the trip planner answered for the routes of the build."""

    queries: int
    queries_failed: int
    failure_pct: float
    pairs_without_public_transport: int
    pairs_without_car: int
    retries: int
    run_id: str | None = Field(
        description="The run whose routes step produced the routes the version links; "
        "`GET /runs/{run_id}/route-failures` lists the failed queries."
    )

    @classmethod
    def from_domain(cls, summary: RoutesSummary) -> "RoutesSummaryResource":
        return cls(
            queries=summary.queries,
            queries_failed=summary.queries_failed,
            failure_pct=summary.failure_pct,
            pairs_without_public_transport=summary.pairs_without_public_transport,
            pairs_without_car=summary.pairs_without_car,
            retries=summary.retries,
            run_id=summary.run_id,
        )


class BaselineResource(BaseModel):
    """Rule `baseline-per-pair v1`: each hub pair's travellers at a demand level of 100 %."""

    lowest: int = Field(
        description="The lowest baseline a hub pair can have: a whole number of travellers at "
        "100 %, from `min_demand` rounded up and at least 1."
    )
    highest: int = Field(
        description="The highest baseline a hub pair can have: a whole number of travellers at "
        "100 %, from `max_demand` rounded down and at least `lowest`."
    )
    total: int | None = Field(
        description="The sum of the stored baselines over the version's hub pairs; null until "
        "the per-pair constants are stored, just after the version's build succeeds."
    )

    @classmethod
    def from_view(cls, view: BaselineView) -> "BaselineResource":
        return cls(lowest=view.lowest, highest=view.highest, total=view.total)


class InstanceVersionResource(BaseModel):
    id: str
    instance_id: str
    number: int
    based_on_id: str | None
    status: Literal["draft", "sealed"]
    created_at: datetime = Field(description="When the version was created.")
    sealed_at: datetime | None = Field(description="When the version was saved; null for a draft.")
    state: str = Field(
        description="`draft`; for a saved version the state of its latest build: `queued`, "
        "`building`, `ready`, `failed` or `cancelled` (`sealed` while it has none)."
    )
    parameters: InstanceParametersResource
    rules: list[RuleResultResource]
    changes: list[ParameterChangeResource] = Field(
        description="The parameters that differ from `based_on_id`, in column order."
    )
    counts: InstanceCounts | None = Field(description="Null until the version is built.")
    routes: RoutesSummaryResource | None = Field(description="Null until the version is built.")
    build_plan: BuildPlanResource
    build_run_id: str | None = Field(
        description="The version's latest build run; null for a draft or a version never built."
    )
    package_defaults: InstanceParametersResource | None = Field(
        description="The model package's default values with the data set's preset centre and "
        "radius, for a draft; null for a saved version or while the package is not known."
    )
    baseline: BaselineResource
    last_slot_duration_s: float | None = Field(
        description="Seconds the last slot of a day run took on this version; null until a day "
        "run measures one."
    )

    @classmethod
    def from_view(cls, view: InstanceVersionView) -> "InstanceVersionResource":
        version = view.version
        return cls(
            id=version.id,
            instance_id=version.instance_id,
            number=version.number,
            based_on_id=version.based_on_id,
            status=version.status,
            created_at=version.created_at,
            sealed_at=version.sealed_at,
            state=view.state,
            parameters=InstanceParametersResource(**version.parameters.as_dict()),
            rules=[RuleResultResource.from_domain(item) for item in view.rules],
            changes=[ParameterChangeResource.from_domain(item) for item in view.changes],
            counts=InstanceCounts(
                **{name: NumberResource.from_domain(item) for name, item in view.counts.items()}
            )
            if view.counts is not None
            else None,
            routes=RoutesSummaryResource.from_domain(view.routes)
            if view.routes is not None
            else None,
            build_plan=BuildPlanResource.from_domain(view.plan, view.build_verdict),
            build_run_id=view.build_run_id,
            package_defaults=InstanceParametersResource(**view.package_defaults.as_dict())
            if view.package_defaults is not None
            else None,
            baseline=BaselineResource.from_view(view.baseline),
            last_slot_duration_s=view.last_slot_duration_s,
        )


class MenuVersion(BaseModel):
    id: str
    number: int
    status: Literal["draft", "sealed"]
    state: str = Field(
        description="`draft`, or the state of the latest build: `queued`, `building`, `ready`, "
        "`failed`, `cancelled` (`sealed` while it has none)."
    )
    pricing_version_count: int
    pricing_version_letters: list[str] = Field(
        description="The letters of the version's pricing versions, in letter order."
    )


class CityInstanceMenuItem(BaseModel):
    id: str
    name: str
    dataset_id: str
    versions: list[MenuVersion]

    @classmethod
    def from_domain(cls, entry: InstanceMenuEntry) -> "CityInstanceMenuItem":
        return cls(
            id=entry.instance.id,
            name=entry.instance.name,
            dataset_id=entry.instance.dataset_id,
            versions=[
                MenuVersion(
                    id=version.id,
                    number=version.number,
                    status=version.status,
                    state=entry.states[version.id],
                    pricing_version_count=len(entry.pricing_letters[version.id]),
                    pricing_version_letters=list(entry.pricing_letters[version.id]),
                )
                for version in entry.versions
            ],
        )


class CityInstanceMenu(BaseModel):
    items: list[CityInstanceMenuItem]


class StationResource(BaseModel):
    station_id: str
    kind: Literal["pt", "bs"] = Field(
        description="`pt` a public transport stop, `bs` a bike station."
    )
    name: str
    lat: float
    lon: float

    @classmethod
    def from_domain(cls, row: StationRow) -> "StationResource":
        return cls(
            station_id=row.station_id, kind=row.kind, name=row.name, lat=row.lat, lon=row.lon
        )


class StationList(BaseModel):
    items: list[StationResource]


class HubResource(BaseModel):
    hub_id: str
    label: str
    lat: float
    lon: float
    outline: dict[str, Any] | None = Field(description="A GeoJSON polygon, or null.")
    pt_station_ids: list[str]
    bike_station_ids: list[str]
    lines: list[str]

    @classmethod
    def from_domain(cls, row: HubRow) -> "HubResource":
        return cls(
            hub_id=row.hub_id,
            label=row.label,
            lat=row.lat,
            lon=row.lon,
            outline=dict(row.outline) if row.outline is not None else None,
            pt_station_ids=list(row.pt_station_ids),
            bike_station_ids=list(row.bike_station_ids),
            lines=list(row.lines),
        )


class HubList(BaseModel):
    items: list[HubResource]


class HubPairResource(BaseModel):
    origin_hub: str
    destination_hub: str
    demand: float
    euclid_dist_m: float

    @classmethod
    def from_domain(cls, row: HubPairRow) -> "HubPairResource":
        return cls(
            origin_hub=row.origin_hub,
            destination_hub=row.destination_hub,
            demand=row.demand,
            euclid_dist_m=row.euclid_dist_m,
        )


class HubPairList(BaseModel):
    items: list[HubPairResource]


class RoutePairResource(BaseModel):
    origin_hub: str
    destination_hub: str

    @classmethod
    def from_domain(cls, row: RoutePairRow) -> "RoutePairResource":
        return cls(origin_hub=row.origin_hub, destination_hub=row.destination_hub)


class RoutePairList(BaseModel):
    items: list[RoutePairResource]


class RouteFailureResource(BaseModel):
    origin_hub: str
    destination_hub: str
    query: Literal["pt_bike", "car"]
    kind: Literal["technical", "no_route"]
    message: str
    attempts: int
    slot: str | None = Field(
        description="The `HHMM` of the slot the query was made for; null for a build's query."
    )

    @classmethod
    def from_domain(cls, failure: RouteFailure, slot_id: str | None) -> "RouteFailureResource":
        return cls(
            origin_hub=failure.origin_hub,
            destination_hub=failure.destination_hub,
            query=failure.query,
            kind=failure.kind,
            message=failure.message,
            attempts=failure.attempts,
            slot=None if slot_id is None else slot_time(slot_id),
        )


class RouteFailureList(BaseModel):
    items: list[RouteFailureResource]


class PricingDayRequest(BaseModel):
    """The day of a pricing version as a request sets it. The server derives its slots; the
    rules of the values are the domain's (422 `time_not_allowed`, `every_not_allowed`,
    `to_not_after_from`, `date_not_offered`)."""

    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    date: OptionalDate = Field(
        description="The day's date, one of the dates offered by "
        "`GET /api/v1/instance-versions/{id}/dates`; null leaves it unset. Checked only when it "
        "differs from the stored date."
    )
    from_: str = Field(
        alias="from", description="The first slot's time, `HHMM` on the 15-min grid (0000 to 2345)."
    )
    to: str = Field(
        description="The last slot's time at the latest, `HHMM` on the 15-min grid, after `from`."
    )
    every: int = Field(description="Minutes between two slots: 15, 30, 60 or 120.")

    def as_domain(self) -> VersionDay:
        return VersionDay(self.date, self.from_, self.to, self.every)


# The default of a field that may be absent but not null; untyped so that it fits any field.
_ABSENT: Any = type(None)

LEVELS_DESCRIPTION = (
    "The demand level of each slot, by its `HHMM`, in percent of the baseline: 10 to 300 in steps "
    "of 10. Complete: a slot of the day's grid absent from it is at 100. A time not on the grid "
    "is 422 `slot_not_on_grid`."
)

STOCK_RULE_DESCRIPTION = (
    "How each slot's start stock is made: `seeded`, every slot from its own seeded draw; "
    "`chained-stock`, every slot after the first from the bikes the previous slot left (rule "
    "`chained-stock v1`). Set by `play-data`; the Lab does not show it. Another value is 422 "
    "`stock_rule_not_allowed`."
)
STOCK_SCALE_DESCRIPTION = (
    "The factor on the seeded start stock, capped at each station's capacity (rule "
    "`more-bikes v1`): 1 to 2. Set by `play-data`; the Lab does not show it. Another value is "
    "422 `stock_scale_not_allowed`."
)
INTERMODAL_FARE_DESCRIPTION = (
    "The integrated bike + public transport fare (CHF): what a bike + PT trip pays for public "
    "transport, given to the model as `pt_price_intermodal`; public transport alone keeps "
    "`pt_fare_chf`. Null: the public transport fare applies to bike + PT trips."
)


class CreatePricingVersionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str | None = Field(default=None, min_length=1, max_length=120)
    based_on: str | None = Field(
        default=None, description="A pricing version of the same instance version to copy."
    )
    day: PricingDayRequest | None = Field(
        default=None,
        description="The day; absent, the default day (no date, 0600 to 1800 every 60), or the "
        "day of `based_on` when it was set up as a day.",
    )
    levels: dict[str, int] | None = Field(default=None, description=LEVELS_DESCRIPTION)
    stock_rule: str | None = Field(
        default=None,
        description=STOCK_RULE_DESCRIPTION + " Absent: `based_on`'s, else `seeded`.",
    )
    stock_scale: ParameterNumber | None = Field(
        default=None, description=STOCK_SCALE_DESCRIPTION + " Absent: `based_on`'s, else 1."
    )
    pt_fare_intermodal_chf: ParameterNumber | None = Field(
        default=None,
        description=INTERMODAL_FARE_DESCRIPTION
        + " Absent or null: the value kept from the last saved version, or `based_on`'s.",
    )


class PricingVersionPatch(BaseModel):
    """Any subset of the eight goal values, the integrated fare, the name, the day and the
    slots' levels. A goal is
    stored as sent: a rule it breaks is reported in the answer, never corrected. A day or levels
    breaking a rule of the day is refused (422) and nothing is stored."""

    model_config = ConfigDict(extra="forbid")

    name: str | None = Field(
        default=None,
        min_length=1,
        max_length=120,
        description="The version's name, trimmed; it may not be blank.",
    )
    cost_bike_chf: ParameterNumber = _UNSET
    lowest_price_chf: ParameterNumber = _UNSET
    ridership_weight: ParameterNumber = _UNSET
    station_balance_weight: ParameterNumber = _UNSET
    pt_fare_chf: ParameterNumber = _UNSET
    car_parking_fee_chf: ParameterNumber = _UNSET
    max_displayed_options: ParameterNumber = _UNSET
    flat_price_per_ride_chf: ParameterNumber = _UNSET
    # The one nullable goal: `null` clears it, absent leaves it as stored.
    pt_fare_intermodal_chf: ParameterNumber | None = Field(
        default=None, description=INTERMODAL_FARE_DESCRIPTION + " Absent: unchanged."
    )
    # Optional, yet not nullable: `null` is refused like a missing number; the default is
    # never read (`day_change()` and `levels_change()` look at the fields the request set).
    day: PricingDayRequest = Field(
        default_factory=_ABSENT,
        description="The new day; its slots are derived again. Without `levels`, each time "
        "still on the grid keeps its stored level and a new time is at 100.",
    )
    levels: dict[str, int] = Field(default_factory=_ABSENT, description=LEVELS_DESCRIPTION)
    stock_rule: str = Field(
        default_factory=_ABSENT, description=STOCK_RULE_DESCRIPTION + " Absent: unchanged."
    )
    stock_scale: ParameterNumber = Field(
        default_factory=_ABSENT, description=STOCK_SCALE_DESCRIPTION + " Absent: unchanged."
    )

    @field_validator("name")
    @classmethod
    def _trimmed(cls, value: str | None) -> str | None:
        if value is None:
            return None
        trimmed = value.strip()
        if not trimmed:
            raise ValueError("The name may not be blank.")
        return trimmed

    def changes(self) -> dict[str, Number | None]:
        names = (*GOAL_NAMES, INTERMODAL_FARE)
        return {name: getattr(self, name) for name in self.model_fields_set if name in names}

    def day_change(self) -> VersionDay | None:
        return self.day.as_domain() if "day" in self.model_fields_set else None

    def levels_change(self) -> dict[str, int] | None:
        return self.levels if "levels" in self.model_fields_set else None

    def stock_change(self) -> tuple[str | None, Number | None]:
        """The stock rule and the stock scale the request set; None for one it left out."""
        return (
            self.stock_rule if "stock_rule" in self.model_fields_set else None,
            self.stock_scale if "stock_scale" in self.model_fields_set else None,
        )


assert set(PricingVersionPatch.model_fields) - {
    "name",
    "day",
    "levels",
    "stock_rule",
    "stock_scale",
    INTERMODAL_FARE,
} == set(GOAL_NAMES)


class PricingGoalsResource(BaseModel):
    cost_bike_chf: float
    lowest_price_chf: float
    ridership_weight: float
    station_balance_weight: float
    pt_fare_chf: float
    car_parking_fee_chf: float
    max_displayed_options: float
    flat_price_kind: Literal["per_ride"]
    flat_price_per_ride_chf: float
    pt_fare_intermodal_chf: float | None = Field(description=INTERMODAL_FARE_DESCRIPTION)


class PricingDayResource(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    date: OptionalDate = Field(description="The day's date; null until it is set.")
    from_: str = Field(alias="from", description="The first slot's time, `HHMM`.")
    to: str = Field(description="The last slot's time at the latest, `HHMM`.")
    every: int = Field(description="Minutes between two slots: 15, 30, 60 or 120.")


class SlotTravellersResource(BaseModel):
    """Rule `baseline-per-pair v1`: the slot's travellers, each figure `slot_travellers(baseline,
    level)` = the baseline times the level, rounded half up, at least 1."""

    per_pair_low: int = Field(
        description="A hub pair's travellers at the slot's level from the lowest baseline of the "
        "instance version (`baseline.lowest`)."
    )
    per_pair_high: int = Field(
        description="A hub pair's travellers at the slot's level from the highest baseline of the "
        "instance version (`baseline.highest`)."
    )
    total: int | None = Field(
        description="The sum of `slot_travellers` over the instance version's stored hub pair "
        "baselines; null until they are stored."
    )


class PricingSlotResource(BaseModel):
    slot: str = Field(description="The slot's time, `HHMM`.")
    level: int = Field(description="The slot's demand level, in percent of the baseline.")
    is_last: bool
    travellers: SlotTravellersResource


class PricingVersionRef(BaseModel):
    id: str
    letter: str


class PricingVersionResource(BaseModel):
    id: str
    instance_version_id: str
    letter: str
    name: str
    status: Literal["draft", "sealed"]
    state: Literal["draft", "queued", "running", "failed", "cancelled", "result"] = Field(
        description="Derived from the day run, the slots and the active run (version_state)."
    )
    queue_position: int | None = Field(
        description="The day run's place in the queue, 1 first; set only when `queued`."
    )
    slots_ended: int | None = Field(
        description="How many slots of the running day run have ended; set only when `running`."
    )
    slots_priced: int = Field(description="How many slots are priced.")
    slots_total: int = Field(description="How many slots the version's day has.")
    based_on_id: str | None
    run_id: str | None = Field(
        description="The id of the version's latest pricing run; null for a draft."
    )
    day_run_id: str | None = Field(
        description="The id of the version's day run: its latest pricing run of scope `day` "
        "that a worker claimed or that is still queued. Null for a draft, and for a version "
        "whose only day run was cancelled while queued and never claimed. A slot run again "
        "never replaces it."
    )
    kept_from: PricingVersionRef | None = Field(
        description="The sealed version whose fare, parking fee, options shown and flat price "
        "this draft kept; null when it started from the default values."
    )
    last_duration_s: float | None = Field(
        description="Seconds the pricing model last took on this instance's data set and "
        "radius, or null when it has not run there."
    )
    created_at: datetime
    sealed_at: datetime | None
    goals: PricingGoalsResource
    day: PricingDayResource
    origin: Literal["one_period", "day"] = Field(
        description="`one_period`: priced as the one period before days, migrated to a one-slot "
        "day; `day`: set up as a day."
    )
    slots: list[PricingSlotResource] = Field(description="In time order.")
    rules: list[PricingRuleResultResource]
    stock_rule: Literal["seeded", "chained-stock"] = Field(description=STOCK_RULE_DESCRIPTION)
    stock_scale: float = Field(description=STOCK_SCALE_DESCRIPTION)

    @classmethod
    def from_view(cls, view: PricingVersionView) -> "PricingVersionResource":
        version = view.version
        return cls(
            id=version.id,
            instance_version_id=version.instance_version_id,
            letter=version.letter,
            name=version.name,
            status=version.status,
            state=view.state.state,
            queue_position=view.state.queue_position,
            slots_ended=view.state.slots_ended,
            slots_priced=view.state.slots_priced,
            slots_total=view.state.slots_total,
            based_on_id=version.based_on_id,
            run_id=view.run_id,
            day_run_id=view.day_run_id,
            kept_from=(
                PricingVersionRef(id=view.kept_from[0], letter=view.kept_from[1])
                if view.kept_from
                else None
            ),
            last_duration_s=view.last_duration_s,
            created_at=version.created_at,
            sealed_at=version.sealed_at,
            goals=PricingGoalsResource(
                **version.goals.as_dict(),
                flat_price_kind=version.goals.flat_price_kind,
                pt_fare_intermodal_chf=version.goals.pt_fare_intermodal_chf,
            ),
            day=PricingDayResource(
                date=None if version.day is None else version.day.date,
                from_="" if version.day is None else version.day.from_,
                to="" if version.day is None else version.day.to,
                every=0 if version.day is None else version.day.every,
            ),
            origin=version.origin,
            slots=[
                PricingSlotResource(
                    slot=item.time,
                    level=item.level,
                    is_last=item.is_last,
                    travellers=SlotTravellersResource(
                        per_pair_low=travellers.per_pair_low,
                        per_pair_high=travellers.per_pair_high,
                        total=travellers.total,
                    ),
                )
                for item, travellers in zip(view.slots, view.travellers, strict=True)
            ],
            rules=[PricingRuleResultResource.from_domain(item) for item in view.rules],
            stock_rule=version.stock_rule,
            stock_scale=version.stock_scale,
        )


class PricingVersionList(BaseModel):
    items: list[PricingVersionResource]


class SlotMeanBikePriceResource(BaseModel):
    """A slot's mean bike price, derived from the model's flows."""

    value: float | None = Field(description="Null when the slot's result has no bike ride.")
    unit: str
    source: Literal["derived"]


class PricingVersionSlotResource(BaseModel):
    """One slot of a pricing version, its state merged across the version's pricing runs."""

    slot: str = Field(description="The slot's time, `HHMM`.")
    level: int = Field(description="The slot's demand level, in percent of the baseline.")
    is_last: bool
    state: SlotStateName = Field(
        description="Its state in the active pricing run that planned it; else `done` when "
        "priced; else `failed` or `not_run` from the latest ended run that touched it."
    )
    priced: bool = Field(
        description="True when the slot has a solve with a solution and both simulations under "
        "one same rule."
    )
    current_step: StepName | None = Field(
        description="The step the slot is in while it is running; null in every other state."
    )
    run_id: str | None = Field(
        description="The run the state comes from; null for a slot no run touched."
    )
    failure: RunSlotFailureResource | None
    mean_bike_price: SlotMeanBikePriceResource | None = Field(
        description="The slot's mean bike price, CHF per bike leg, from its result summary at "
        "the current derivation version; null when the slot is not priced or its solve has no "
        "summary at that version."
    )


class PricingVersionSlotList(BaseModel):
    slots: list[PricingVersionSlotResource] = Field(description="In slot order.")
    state: Literal["draft", "queued", "running", "failed", "cancelled", "result"] = Field(
        description="The version's state, as on the version (version_state)."
    )
    queue_position: int | None
    slots_ended: int | None
    slots_priced: int
    slots_total: int

    @classmethod
    def from_view(cls, view: VersionSlots) -> "PricingVersionSlotList":
        return cls(
            slots=[
                PricingVersionSlotResource(
                    slot=slot.time,
                    level=slot.level,
                    is_last=slot.is_last,
                    state=merged.state,
                    priced=merged.priced,
                    current_step=merged.current_step,
                    run_id=merged.run_id,
                    failure=None
                    if merged.failure is None
                    else RunSlotFailureResource.from_domain(merged.failure),
                    mean_bike_price=None
                    if price is None
                    else SlotMeanBikePriceResource(
                        value=price.value, unit=price.unit, source=price.source
                    ),
                )
                for (slot, merged), price in zip(view.slots, view.mean_bike_prices, strict=True)
            ],
            state=view.state.state,
            queue_position=view.state.queue_position,
            slots_ended=view.state.slots_ended,
            slots_priced=view.state.slots_priced,
            slots_total=view.state.slots_total,
        )


def _optional(item: OptionalNumber) -> OptionalNumberResource:
    return OptionalNumberResource.from_domain(item)


def _day_number(item: DayNumber) -> DayNumberResource:
    return DayNumberResource.from_domain(item)


class SlotOptionLegResource(BaseModel):
    mode: str
    line: str | None
    distance: OptionalNumberResource


class SlotOptionResource(BaseModel):
    """An offered PT + bike option of a slot: its lowest- or its highest-priced one."""

    arc_id: str
    origin_hub: str
    destination_hub: str
    origin_name: str
    destination_name: str
    bike_price: OptionalNumberResource
    legs: list[SlotOptionLegResource]
    bike_leg_distance: OptionalNumberResource
    trip_distance: OptionalNumberResource
    duration: OptionalNumberResource
    bike_legs: OptionalNumberResource
    options_at_price: OptionalNumberResource

    @classmethod
    def of(cls, option: SlotOption | None) -> "SlotOptionResource | None":
        if option is None:
            return None
        return cls(
            arc_id=option.arc_id,
            origin_hub=option.origin_hub,
            destination_hub=option.destination_hub,
            origin_name=option.origin_name,
            destination_name=option.destination_name,
            bike_price=_optional(option.bike_price),
            legs=[
                SlotOptionLegResource(
                    mode=leg.mode, line=leg.line, distance=_optional(leg.distance)
                )
                for leg in option.legs
            ],
            bike_leg_distance=_optional(option.bike_leg_distance),
            trip_distance=_optional(option.trip_distance),
            duration=_optional(option.duration),
            bike_legs=_optional(option.bike_legs),
            options_at_price=_optional(option.options_at_price),
        )


class FloorOptionResource(BaseModel):
    arc_id: str
    origin_hub: str
    destination_hub: str
    bike_leg_distance: OptionalNumberResource
    trip_distance: OptionalNumberResource

    @classmethod
    def from_domain(cls, option: FloorOption) -> "FloorOptionResource":
        return cls(
            arc_id=option.arc_id,
            origin_hub=option.origin_hub,
            destination_hub=option.destination_hub,
            bike_leg_distance=_optional(option.bike_leg_distance),
            trip_distance=_optional(option.trip_distance),
        )


class SlotSummaryResource(BaseModel):
    """A slot's stored numbers for the current derivation and simulation rule."""

    rule_id: str
    rule_version: int
    derivation_version: int
    numbers: dict[str, OptionalNumberResource]
    lowest_option: SlotOptionResource | None
    highest_option: SlotOptionResource | None
    floor_options: list[FloorOptionResource] = Field(
        description="The options offered at the slot's lowest price, with their distances."
    )
    solver_status_name: str

    @classmethod
    def from_domain(cls, summary: SlotSummary) -> "SlotSummaryResource":
        return cls(
            rule_id=summary.rule_id,
            rule_version=summary.rule_version,
            derivation_version=summary.derivation_version,
            numbers={name: _optional(item) for name, item in summary.numbers.items()},
            lowest_option=SlotOptionResource.of(summary.lowest_option),
            highest_option=SlotOptionResource.of(summary.highest_option),
            floor_options=[FloorOptionResource.from_domain(item) for item in summary.floor_options],
            solver_status_name=summary.solver_status_name,
        )


class DaySlotResource(BaseModel):
    slot: str = Field(description="The slot's time, `HHMM`.")
    level: int = Field(description="The slot's demand level, in percent of the baseline.")
    is_last: bool
    state: DaySlotState = Field(
        description="`waiting_again` while a run of scope `slot` on the slot is queued, "
        "`running_again` while it runs; else `summarised` (priced, with a summary for the "
        "current derivation and rule), `not_summarised` (priced, without one) or `not_priced`."
    )
    failure: RunSlotFailureResource | None = Field(
        description="Why the latest run that touched the slot failed it; null otherwise."
    )
    summary: SlotSummaryResource | None = Field(
        description="The slot's current summary; null without one."
    )

    @classmethod
    def from_domain(cls, item: DaySlot) -> "DaySlotResource":
        return cls(
            slot=item.slot.time,
            level=item.slot.level,
            is_last=item.slot.is_last,
            state=item.state,
            failure=None
            if item.failure is None
            else RunSlotFailureResource.from_domain(item.failure),
            summary=None if item.summary is None else SlotSummaryResource.from_domain(item.summary),
        )


class DayFloorGroupResource(BaseModel):
    """The options at the day's lowest price over the slots whose lowest price it is."""

    options: DayNumberResource
    bike_leg_distance_min: DayNumberResource
    bike_leg_distance_max: DayNumberResource
    bike_leg_distance_median: DayNumberResource
    trip_distance_median: DayNumberResource

    @classmethod
    def from_domain(cls, group: FloorGroup) -> "DayFloorGroupResource":
        return cls(
            options=_day_number(group.options),
            bike_leg_distance_min=_day_number(group.bike_leg_distance_min),
            bike_leg_distance_max=_day_number(group.bike_leg_distance_max),
            bike_leg_distance_median=_day_number(group.bike_leg_distance_median),
            trip_distance_median=_day_number(group.trip_distance_median),
        )


class DayLowestResource(BaseModel):
    price: DayNumberResource
    slot: str | None = Field(description="The earliest slot at that price, `HHMM`.")
    option: SlotOptionResource | None
    at_lowest_allowed: bool | None = Field(
        description="True when the price equals the lowest price allowed (within 1e-9); null "
        "with the price."
    )
    floor: DayFloorGroupResource | None

    @classmethod
    def from_domain(cls, lowest: DayLowest) -> "DayLowestResource":
        return cls(
            price=_day_number(lowest.price),
            slot=None if lowest.slot_id is None else slot_time(lowest.slot_id),
            option=SlotOptionResource.of(lowest.option),
            at_lowest_allowed=lowest.at_lowest_allowed,
            floor=None if lowest.floor is None else DayFloorGroupResource.from_domain(lowest.floor),
        )


class DayHighestResource(BaseModel):
    price: DayNumberResource
    slot: str | None = Field(description="The earliest slot at that price, `HHMM`.")
    option: SlotOptionResource | None
    other_options_at_price: DayNumberResource | None

    @classmethod
    def from_domain(cls, highest: DayHighest) -> "DayHighestResource":
        return cls(
            price=_day_number(highest.price),
            slot=None if highest.slot_id is None else slot_time(highest.slot_id),
            option=SlotOptionResource.of(highest.option),
            other_options_at_price=None
            if highest.other_options_at_price is None
            else _day_number(highest.other_options_at_price),
        )


class DayModalSplitResource(BaseModel):
    travellers: dict[str, DayNumberResource] = Field(
        description="Per mode (`pt_bike`, `pt_only`, `car`), summed over the slots."
    )
    car_share: DayNumberResource

    @classmethod
    def from_domain(cls, split: DayModalSplit) -> "DayModalSplitResource":
        return cls(
            travellers={mode: _day_number(item) for mode, item in split.travellers.items()},
            car_share=_day_number(split.car_share),
        )


class DayComparisonResource(BaseModel):
    model: DayNumberResource = Field(description="With the model's prices.")
    flat: DayNumberResource = Field(description="With the flat price.")
    change: DayNumberResource = Field(description="The model's figure minus the flat figure.")

    @classmethod
    def from_domain(cls, comparison: DayComparison) -> "DayComparisonResource":
        return cls(
            model=_day_number(comparison.model),
            flat=_day_number(comparison.flat),
            change=_day_number(comparison.change),
        )


class DaySlotFiguresResource(BaseModel):
    """A summarised slot's figures for the charts; stations empty or full exist only here."""

    slot: str = Field(description="The slot's time, `HHMM`.")
    bike_price_min: OptionalNumberResource
    bike_price_max: OptionalNumberResource
    car_share_flat: OptionalNumberResource
    car_share_model: OptionalNumberResource
    car_share_change: OptionalNumberResource = Field(
        description="The model's car share minus the flat one, in points."
    )
    stations_empty_model: OptionalNumberResource
    stations_full_model: OptionalNumberResource
    stations_empty_flat: OptionalNumberResource
    stations_full_flat: OptionalNumberResource

    @classmethod
    def from_domain(cls, item: SlotFigures) -> "DaySlotFiguresResource":
        return cls(
            slot=slot_time(item.slot_id),
            bike_price_min=_optional(item.bike_price_min),
            bike_price_max=_optional(item.bike_price_max),
            car_share_flat=_optional(item.car_share_flat),
            car_share_model=_optional(item.car_share_model),
            car_share_change=_optional(item.car_share_change),
            stations_empty_model=_optional(item.stations_empty_model),
            stations_full_model=_optional(item.stations_full_model),
            stations_empty_flat=_optional(item.stations_empty_flat),
            stations_full_flat=_optional(item.stations_full_flat),
        )


class DayFiguresResource(BaseModel):
    """The day's figures, computed by the demonstrator from the summarised slots only, each
    mean weighted by the model's bike rides; no day figure of stations empty or full."""

    runs: int = Field(description="The summarised slots.")
    mean_bike_price: DayNumberResource
    mean_bike_leg_distance: DayNumberResource
    mean_trip_distance: DayNumberResource
    lowest: DayLowestResource
    highest: DayHighestResource
    bike_price_min: DayNumberResource
    bike_price_max: DayNumberResource
    modal_split_flat: DayModalSplitResource
    modal_split_model: DayModalSplitResource
    car_share_change: DayNumberResource = Field(
        description="The model's car share minus the flat one over the day, in points."
    )
    rule_name: str = Field(description="The simulation rule, `{rule id} v{rule version}`.")
    profit: DayComparisonResource
    ridership: DayComparisonResource
    mean_price_paid: DayComparisonResource
    slots: list[DaySlotFiguresResource] = Field(description="The summarised slots, in order.")

    @classmethod
    def from_domain(cls, figures: DayFigures) -> "DayFiguresResource":
        return cls(
            runs=figures.runs,
            mean_bike_price=_day_number(figures.mean_bike_price),
            mean_bike_leg_distance=_day_number(figures.mean_bike_leg_distance),
            mean_trip_distance=_day_number(figures.mean_trip_distance),
            lowest=DayLowestResource.from_domain(figures.lowest),
            highest=DayHighestResource.from_domain(figures.highest),
            bike_price_min=_day_number(figures.bike_price_min),
            bike_price_max=_day_number(figures.bike_price_max),
            modal_split_flat=DayModalSplitResource.from_domain(figures.modal_split_flat),
            modal_split_model=DayModalSplitResource.from_domain(figures.modal_split_model),
            car_share_change=_day_number(figures.car_share_change),
            rule_name=figures.rule_name,
            profit=DayComparisonResource.from_domain(figures.profit),
            ridership=DayComparisonResource.from_domain(figures.ridership),
            mean_price_paid=DayComparisonResource.from_domain(figures.mean_price_paid),
            slots=[DaySlotFiguresResource.from_domain(item) for item in figures.slots],
        )


class ComputeCellResource(BaseModel):
    state: Literal["done", "reused", "failed", "none"] = Field(
        description="`reused`: the step was kept; `none`: cancelled, pending or not run."
    )
    seconds: float

    @classmethod
    def from_domain(cls, cell: ComputeCell) -> "ComputeCellResource":
        return cls(state=cell.state, seconds=cell.seconds)


class ComputeCellsResource(BaseModel):
    routes: ComputeCellResource
    travellers_and_bikes: ComputeCellResource
    pricing_model: ComputeCellResource
    traveller_simulation: ComputeCellResource


class ComputeSecondsResource(BaseModel):
    routes: float
    travellers_and_bikes: float
    pricing_model: float
    traveller_simulation: float


class ComputeRowResource(BaseModel):
    slot: str = Field(description="The slot's time, `HHMM`.")
    run_id: str
    cells: ComputeCellsResource
    instance_building: float = Field(description="Routes + travellers and bikes, seconds.")
    total: float = Field(description="Instance building + pricing model + simulation, seconds.")

    @classmethod
    def from_domain(cls, row: ComputeRow) -> "ComputeRowResource":
        return cls(
            slot=slot_time(row.slot_id),
            run_id=row.run_id,
            cells=ComputeCellsResource(
                **{
                    name.value: ComputeCellResource.from_domain(cell)
                    for name, cell in row.cells.items()
                }
            ),
            instance_building=row.instance_building,
            total=row.total,
        )


class ComputeTotalsResource(BaseModel):
    cells: ComputeSecondsResource
    instance_building: float
    total: float
    runs: int = Field(description="The number of rows.")


class InstanceBuildResource(BaseModel):
    finished_on: date
    seconds: float


class ComputeTimeResource(BaseModel):
    """One row per (slot, ended run) in which a step of the slot started; the instance
    version's build is outside every total."""

    rows: list[ComputeRowResource] = Field(description="By slot, then by the run's queue time.")
    totals: ComputeTotalsResource
    instance_build: InstanceBuildResource | None = Field(
        description="The latest succeeded build run of the instance version; null without one."
    )

    @classmethod
    def from_domain(cls, time: ComputeTime) -> "ComputeTimeResource":
        build = time.instance_build
        return cls(
            rows=[ComputeRowResource.from_domain(row) for row in time.rows],
            totals=ComputeTotalsResource(
                cells=ComputeSecondsResource(
                    **{name.value: seconds for name, seconds in time.totals.cells.items()}
                ),
                instance_building=time.totals.instance_building,
                total=time.totals.total,
                runs=time.totals.runs,
            ),
            instance_build=None
            if build is None
            else InstanceBuildResource(finished_on=build.finished_on, seconds=build.seconds),
        )


class DayResource(BaseModel):
    """The day of a version whose day run has started."""

    pricing_version_id: str
    letter: str
    name: str
    origin: Literal["one_period", "day"]
    day: PricingDayResource
    flat_price: float = Field(description="The flat price per ride, CHF.")
    lowest_price_allowed: float = Field(description="The goal of the lowest price, CHF.")
    slots: list[DaySlotResource] = Field(description="In slot order.")
    day_figures: DayFiguresResource | None = Field(description="Null when no slot is summarised.")
    compute_time: ComputeTimeResource

    @classmethod
    def from_view(cls, view: DayView) -> "DayResource":
        version = view.version
        day = version.day
        return cls(
            pricing_version_id=version.id,
            letter=version.letter,
            name=version.name,
            origin=version.origin,
            day=PricingDayResource(
                date=None if day is None else day.date,
                from_="" if day is None else day.from_,
                to="" if day is None else day.to,
                every=0 if day is None else day.every,
            ),
            flat_price=float(version.goals.flat_price_per_ride_chf),
            lowest_price_allowed=float(version.goals.lowest_price_chf),
            slots=[DaySlotResource.from_domain(item) for item in view.slots],
            day_figures=None
            if view.figures is None
            else DayFiguresResource.from_domain(view.figures),
            compute_time=ComputeTimeResource.from_domain(view.compute_time),
        )


class HubRefResource(BaseModel):
    id: str
    name: str

    @classmethod
    def from_domain(cls, hub: HubRef) -> "HubRefResource":
        return cls(id=hub.id, name=hub.name)


class HubPairSlotPriceCell(BaseModel):
    slot: str = Field(description="The slot's time, `HHMM`.")
    state: Literal["priced", "no_bike_option", "not_priced"]
    mean_bike_price: OptionalNumberResource | None = Field(
        description="At a `priced` cell, the pair's mean bike price (null over no ride); null "
        "at the others."
    )


class HubPairSlotPriceRow(BaseModel):
    origin_hub: HubRefResource
    destination_hub: HubRefResource
    cells: list[HubPairSlotPriceCell] = Field(description="One per slot, in slot order.")

    @classmethod
    def from_domain(cls, pair: PairSlotPrices) -> "HubPairSlotPriceRow":
        return cls(
            origin_hub=HubRefResource.from_domain(pair.origin),
            destination_hub=HubRefResource.from_domain(pair.destination),
            cells=[
                HubPairSlotPriceCell(
                    slot=slot_time(cell.slot_id),
                    state=cell.state,
                    mean_bike_price=None
                    if cell.mean_bike_price is None
                    else _optional(cell.mean_bike_price),
                )
                for cell in pair.cells
            ],
        )


class HubPairSlotPriceList(BaseModel):
    slots: list[str] = Field(description="Every slot of the version, `HHMM`, in order.")
    pairs: list[HubPairSlotPriceRow] = Field(
        description="One per candidate hub pair of the instance version."
    )

    @classmethod
    def from_domain(cls, found: HubPairSlotPrices) -> "HubPairSlotPriceList":
        return cls(
            slots=[item.time for item in found.slots],
            pairs=[HubPairSlotPriceRow.from_domain(pair) for pair in found.pairs],
        )


class PricingVersionSimulationResource(BaseModel):
    """One stored simulation of a pricing version: a slot under a price scheme and a rule."""

    slot: str = Field(description="The slot's time, `HHMM`.")
    price_scheme: Literal["model_prices", "flat"]
    rule_id: str
    rule_version: int
    rule_parameters: dict[str, float]
    rule_current: bool = Field(
        description="True when the rule is the one the live worker uses now; false for every "
        "simulation when no worker is live."
    )
    simulation_key: str
    created_at: datetime

    @classmethod
    def from_view(cls, view: VersionSimulation) -> "PricingVersionSimulationResource":
        linked = view.linked
        return cls(
            slot=slot_time(linked.slot_id),
            price_scheme=linked.price_scheme,
            rule_id=linked.rule_id,
            rule_version=linked.rule_version,
            rule_parameters=dict(linked.rule_parameters),
            rule_current=view.rule_current,
            simulation_key=linked.simulation_key,
            created_at=linked.created_at,
        )


class PricingVersionSimulationList(BaseModel):
    items: list[PricingVersionSimulationResource]


def _number(item: DomainNumber | None) -> "NumberResource | None":
    return None if item is None else NumberResource.from_domain(item)


def _numbers(items: Mapping[str, DomainNumber]) -> "dict[str, NumberResource]":
    return {name: NumberResource.from_domain(item) for name, item in items.items()}


class GoalResource(BaseModel):
    """One goal: what the model's own result says (absent when it says nothing), the value
    simulated with the model's prices and with the flat price, and their difference."""

    name: Literal[
        "ridership",
        "revenue",
        "cost",
        "profit",
        "mean_bike_price",
        "stations_empty",
        "stations_full",
    ]
    model: NumberResource | None
    model_prices: NumberResource | None
    flat: NumberResource | None
    change: NumberResource | None = Field(
        description="The simulation with the model's prices minus the simulation with the flat "
        "price; absent when either value is."
    )

    @classmethod
    def from_domain(cls, item: GoalComparison) -> "GoalResource":
        return cls(
            name=item.name,
            model=_number(item.model),
            model_prices=_number(item.model_prices),
            flat=_number(item.flat),
            change=_number(item.change),
        )


class SimulationResultResource(BaseModel):
    """The latest simulation of one price scheme."""

    price_scheme: Literal["model_prices", "flat"]
    slot: str = Field(description="The slot's time, `HHMM`.")
    rule_id: str
    rule_version: int
    rule_parameters: dict[str, float]
    rule_current: bool
    simulation_key: str
    created_at: datetime
    travellers: dict[str, NumberResource] = Field(
        description="Travellers per mode: `pt_bike`, `pt_only`, `car`."
    )
    displaced: NumberResource
    unserved: NumberResource
    bike_rides: NumberResource
    revenue: NumberResource
    cost: NumberResource

    @classmethod
    def from_domain(cls, item: SimulationResult) -> "SimulationResultResource":
        summary = item.summary
        return cls(
            price_scheme=item.link.price_scheme,
            slot=slot_time(item.link.slot_id),
            rule_id=item.link.rule_id,
            rule_version=item.link.rule_version,
            rule_parameters=dict(summary.rule_parameters),
            rule_current=item.rule_current,
            simulation_key=item.link.simulation_key,
            created_at=item.link.created_at,
            travellers={
                mode: NumberResource(
                    value=count, unit="travellers", source="simulation", group="headline"
                )
                for mode, count in summary.travellers_per_mode.items()
            },
            displaced=NumberResource(
                value=summary.displaced, unit="travellers", source="simulation", group="headline"
            ),
            unserved=NumberResource(
                value=summary.unserved, unit="travellers", source="simulation", group="headline"
            ),
            bike_rides=NumberResource(
                value=summary.bike_rides, unit="bike_rides", source="simulation", group="headline"
            ),
            revenue=NumberResource.from_domain(item.goals["revenue"]),
            cost=NumberResource.from_domain(item.goals["cost"]),
        )


class StoredSimulationResource(BaseModel):
    """One stored simulation of the version (older rules included), as stories 3-9 to 3-12
    read it."""

    price_scheme: Literal["model_prices", "flat"]
    slot: str = Field(description="The slot's time, `HHMM`.")
    rule_id: str
    rule_version: int
    simulation_key: str
    created_at: datetime
    bike_rides: NumberResource
    revenue: NumberResource
    cost: NumberResource

    @classmethod
    def from_domain(cls, item: StoredSimulationFigures) -> "StoredSimulationResource":
        return cls(
            price_scheme=item.link.price_scheme,
            slot=slot_time(item.link.slot_id),
            rule_id=item.link.rule_id,
            rule_version=item.link.rule_version,
            simulation_key=item.link.simulation_key,
            created_at=item.link.created_at,
            bike_rides=NumberResource.from_domain(item.bike_rides),
            revenue=NumberResource.from_domain(item.revenue),
            cost=NumberResource.from_domain(item.cost),
        )


class PackageMetricResource(BaseModel):
    name: str = Field(description="The package's own name (`optimizer/metrics.py`).")
    number: NumberResource | None = Field(
        description="Null when the package has nothing to compute it from."
    )


class AdvancedResource(BaseModel):
    """The technical numbers: only here, never among the headline ones."""

    solver_status_name: str
    numbers: dict[str, NumberResource]
    package_metrics: list[PackageMetricResource] = Field(
        description="The package's own summary, unchanged, in the order of the researchers' "
        "notebook; empty when none is stored. Its profit and revenue (`package_money`) count the "
        "price per minute of ride and a fixed cost of 0.5, and its transfers are in minutes."
    )


class SimulationProvenanceResource(BaseModel):
    price_scheme: Literal["model_prices", "flat"]
    rule_id: str
    rule_version: int
    created_at: datetime


class ProvenanceResource(BaseModel):
    run_id: str
    solve_key: str
    derivation_version: int
    package_fingerprint: str
    package_version: str | None
    package_commit: str | None
    package_dirty: bool | None
    gurobi_version: str
    licence_kind: str
    solver_parameters: dict[str, Any]
    dependency_lock_sha256: str
    platform: str
    demonstrator_version: str
    input_keys: dict[str, str] = Field(description="The key of each build step's artefact.")
    gtfs_sha256: str | None
    gbfs_sha256: str | None
    timetable_valid_from: date | None
    timetable_valid_to: date | None
    routing_date: date | None
    routing_time: time | None
    routing_date_provisional: bool | None
    bike_stations_fetched_at: datetime | None
    timetable_operator: str | None = Field(
        description="The agency names of the timetable's agency.txt, joined by a comma."
    )
    bike_stations_source_url: str | None = Field(
        description="The address the bike-station snapshot was fetched from."
    )
    simulations: list[SimulationProvenanceResource] = Field(
        description="The rule and the date of the latest simulation of each scheme."
    )

    @classmethod
    def from_domain(cls, item: Provenance) -> "ProvenanceResource":
        fields = dict(item.__dict__)
        fields["simulations"] = [
            SimulationProvenanceResource(
                price_scheme=found.price_scheme,
                rule_id=found.rule_id,
                rule_version=found.rule_version,
                created_at=found.created_at,
            )
            for found in item.simulations
        ]
        return cls(**fields)


class PricingResultResponse(SlotSelection):
    pricing_version_id: str
    headline: dict[str, NumberResource]
    goals: list[GoalResource]
    simulations: list[SimulationResultResource] = Field(
        description="The latest simulation of each scheme: `model_prices`, then `flat`."
    )
    simulation_history: list[StoredSimulationResource]
    model_split: dict[str, NumberResource]
    advanced: AdvancedResource
    coefficients: dict[str, NumberResource | None] | None = Field(
        description="The choice-model coefficients read from the package source, each null when "
        "not found; null as a whole when the package fingerprint is not stored."
    )
    hub_pairs_with_bike_option: NumberResource
    hub_pairs_with_routes: NumberResource | None = Field(
        description="The hub pairs the open slot's routes step routed, counted from its "
        "routes artefact; null when the slot has none."
    )
    provenance: ProvenanceResource

    @classmethod
    def from_domain(cls, result: PricingResult) -> "PricingResultResponse":
        return cls(
            pricing_version_id=result.version.id,
            **slot_selection(result.slot, result.date),
            headline=_numbers(result.headline),
            goals=[GoalResource.from_domain(item) for item in result.goals],
            simulations=[SimulationResultResource.from_domain(item) for item in result.simulations],
            simulation_history=[
                StoredSimulationResource.from_domain(item) for item in result.simulation_history
            ],
            model_split=_numbers(result.model_split),
            advanced=AdvancedResource(
                solver_status_name=result.solver_status_name,
                numbers=_numbers(result.advanced),
                package_metrics=[
                    PackageMetricResource(name=item.name, number=_number(item.number))
                    for item in result.package_metrics
                ],
            ),
            coefficients=None
            if result.coefficients is None
            else {name: _number(item) for name, item in result.coefficients.items()},
            hub_pairs_with_bike_option=NumberResource.from_domain(
                result.numbers.numbers["hub_pairs_with_bike_option"]
            ),
            hub_pairs_with_routes=NumberResource.from_domain(result.hub_pairs_with_routes)
            if result.hub_pairs_with_routes is not None
            else None,
            provenance=ProvenanceResource.from_domain(result.provenance),
        )


class RouteLegResource(BaseModel):
    mode: str
    duration_s: float
    distance_m: float
    line_kind: Literal["street", "shape", "straight"]
    line: str | None = Field(
        description=(
            "The line's public code; null for a leg without one (a street leg) and for a leg"
            " stored before the names were kept."
        )
    )
    from_place: str | None = Field(
        description=(
            "Where the leg starts; null when the trip planner gave no name and for a leg"
            " stored before the names were kept."
        )
    )
    to_place: str | None = Field(
        description=(
            "Where the leg ends; null when the trip planner gave no name and for a leg"
            " stored before the names were kept."
        )
    )


class OptionResultResource(BaseModel):
    arc_id: str
    mode: Literal["pt_bike", "pt_only", "car"]
    legs: list[RouteLegResource]
    duration: NumberResource
    bike_legs: NumberResource | None
    bike_price: NumberResource | None = Field(
        description="Absent when the model does not offer it."
    )
    riders: NumberResource | None = Field(description="Absent when the model has no row for it.")

    @classmethod
    def from_domain(cls, item: OptionResult) -> "OptionResultResource":
        return cls(
            arc_id=item.arc_id,
            mode=item.mode,
            legs=[
                RouteLegResource(
                    mode=leg.mode,
                    duration_s=leg.duration_s,
                    distance_m=leg.distance_m,
                    line_kind=leg.line_kind,
                    line=leg.line,
                    from_place=leg.from_place,
                    to_place=leg.to_place,
                )
                for leg in item.legs
            ],
            duration=NumberResource.from_domain(item.duration_s),
            bike_legs=_number(item.bike_legs),
            bike_price=_number(item.bike_price),
            riders=_number(item.riders),
        )


class HubPairResultResource(BaseModel):
    origin_hub: str
    destination_hub: str
    mean_bike_price: NumberResource | None = Field(
        description="Absent when the pair has no offered PT + bike option."
    )
    min_bike_price: NumberResource | None
    max_bike_price: NumberResource | None
    travellers: dict[str, NumberResource] = Field(
        description="Travellers per mode of the model's own result."
    )
    options: list[OptionResultResource]

    @classmethod
    def from_domain(cls, item: HubPairResult) -> "HubPairResultResource":
        numbers = item.numbers
        return cls(
            origin_hub=numbers.origin_hub,
            destination_hub=numbers.destination_hub,
            mean_bike_price=_number(numbers.mean_bike_price),
            min_bike_price=_number(numbers.min_bike_price),
            max_bike_price=_number(numbers.max_bike_price),
            travellers=_numbers(numbers.travellers),
            options=[OptionResultResource.from_domain(option) for option in item.options],
        )


class HubPairResultList(SlotSelection):
    items: list[HubPairResultResource]


class HubResultResource(BaseModel):
    hub_id: str
    label: str
    lat: float
    lon: float
    rides_starting: NumberResource
    rides_ending: NumberResource
    mean_bike_price: NumberResource | None = Field(
        description="Over the offered options that start at the hub; absent without any."
    )

    @classmethod
    def from_domain(cls, item: HubResult) -> "HubResultResource":
        return cls(
            hub_id=item.hub.hub_id,
            label=item.hub.label,
            lat=item.hub.lat,
            lon=item.hub.lon,
            rides_starting=NumberResource.from_domain(item.numbers.rides_starting),
            rides_ending=NumberResource.from_domain(item.numbers.rides_ending),
            mean_bike_price=_number(item.numbers.mean_bike_price),
        )


class HubResultList(SlotSelection):
    items: list[HubResultResource]


class ShowcaseRequest(BaseModel):
    pricing_version_id: str
    slot: str = Field(
        description="The slot's `HHMM`, read as `?period=` is; on a migrated version its legacy "
        "key resolves. A slot without a result is refused, never replaced.",
    )


class ShowcasePointResource(BaseModel):
    lat: NumberResource
    lon: NumberResource

    @classmethod
    def from_view(cls, point: ShowcasePoint) -> "ShowcasePointResource":
        return cls(
            lat=NumberResource.from_domain(point.lat), lon=NumberResource.from_domain(point.lon)
        )


class ShowcaseScope(BaseModel):
    dataset_id: str = Field(description="The city data set of the instance version.")
    city: str = Field(description='The city of the data set, e.g. "Geneva".')
    radius_km: NumberResource = Field(description="The radius of the instance version, in km.")


class ShowcaseRule(BaseModel):
    id: str = Field(description="The simulation rule's id.")
    version: int = Field(description="The simulation rule's version.")
    rule_current: bool = Field(
        description="Whether the live worker runs this rule version; false marks the older rule."
    )


class ShowcaseStudyCircle(BaseModel):
    centre: ShowcasePointResource
    radius_m: NumberResource


class ShowcaseHubResource(BaseModel):
    id: str
    centre: ShowcasePointResource
    outline: dict[str, Any] | None = Field(
        description="The hub's outline as GeoJSON, when it has one."
    )


class ShowcaseHubPairResource(BaseModel):
    origin_hub: str
    destination_hub: str
    origin: ShowcasePointResource = Field(description="The centre of the origin hub.")
    destination: ShowcasePointResource = Field(description="The centre of the destination hub.")
    mean_bike_price: NumberResource = Field(
        description=(
            "Σ p·k·q / Σ k·q over the pair's offered options, computed from the model's flows."
        )
    )
    bike_rides: NumberResource = Field(
        description="Σ k·q over the pair's offered options, computed from the model's flows."
    )


class ShowcaseResponse(BaseModel):
    pricing_version_id: str
    slot: str = Field(description="The marked slot's time, `HHMM`.")
    date: OptionalDate = Field(description="The version's date; null when it has none.")
    marked_at: datetime
    letter: str
    instance_version_id: str
    instance_version_name: str
    headline: dict[str, NumberResource]
    scope: ShowcaseScope
    car_share_flat: NumberResource = Field(
        description="Car trips per 100 simulated travellers with the flat price, in points."
    )
    car_share_version: NumberResource = Field(
        description="Car trips per 100 simulated travellers with the version's prices, in points."
    )
    car_share_difference: NumberResource = Field(
        description=(
            "`car_share_flat` minus `car_share_version`, in points; above 0: fewer car trips."
        )
    )
    flat_price: NumberResource = Field(description="The version's flat price per ride, in CHF.")
    rule: ShowcaseRule
    study_circle: ShowcaseStudyCircle
    hubs: list[ShowcaseHubResource]
    hub_pairs: list[ShowcaseHubPairResource] = Field(
        description="The hub pairs with bike rides, ordered by origin and destination hub."
    )

    @classmethod
    def from_view(cls, view: ShowcaseView) -> "ShowcaseResponse":
        return cls(
            pricing_version_id=view.mark.pricing_version_id,
            slot=view.slot,
            date=view.date,
            marked_at=view.mark.marked_at,
            letter=view.letter,
            instance_version_id=view.instance_version_id,
            instance_version_name=view.instance_version_name,
            headline=_numbers(view.headline),
            scope=ShowcaseScope(
                dataset_id=view.dataset_id,
                city=view.city,
                radius_km=NumberResource.from_domain(view.radius_km),
            ),
            car_share_flat=NumberResource.from_domain(view.car_share_flat),
            car_share_version=NumberResource.from_domain(view.car_share_version),
            car_share_difference=NumberResource.from_domain(view.car_share_difference),
            flat_price=NumberResource.from_domain(view.flat_price),
            rule=ShowcaseRule(
                id=view.rule_id, version=view.rule_version, rule_current=view.rule_current
            ),
            study_circle=ShowcaseStudyCircle(
                centre=ShowcasePointResource.from_view(view.circle_centre),
                radius_m=NumberResource.from_domain(view.circle_radius_m),
            ),
            hubs=[
                ShowcaseHubResource(
                    id=hub.hub_id,
                    centre=ShowcasePointResource.from_view(hub.centre),
                    outline=hub.outline,
                )
                for hub in view.hubs
            ],
            hub_pairs=[
                ShowcaseHubPairResource(
                    origin_hub=pair.origin_hub,
                    destination_hub=pair.destination_hub,
                    origin=ShowcasePointResource.from_view(pair.origin),
                    destination=ShowcasePointResource.from_view(pair.destination),
                    mean_bike_price=NumberResource.from_domain(pair.mean_bike_price),
                    bike_rides=NumberResource.from_domain(pair.bike_rides),
                )
                for pair in view.hub_pairs
            ],
        )


class ComparisonInstanceVersion(BaseModel):
    id: str
    name: str = Field(description='The instance name and number, as "{name} v{number}".')


class PackageResource(BaseModel):
    fingerprint: str
    commit: str | None


class ComparedSimulationResource(BaseModel):
    """A simulation a compared version is read with: the latest of its scheme."""

    price_scheme: Literal["model_prices", "flat"]
    simulation_key: str
    rule_id: str
    rule_version: int
    rule_parameters: dict[str, float]
    rule_current: bool


class NearestSlotsResource(BaseModel):
    before: str | None = Field(
        description="The latest priced slot before the time compared, `HHMM`; null when none."
    )
    after: str | None = Field(
        description="The earliest priced slot after the time compared, `HHMM`; null when none."
    )


class DayLinePointResource(BaseModel):
    slot: str = Field(description="The slot's time, `HHMM`.")
    is_last: bool
    state: Literal["priced", "not_priced", "not_summarised"] = Field(
        description="`priced` with its current summary, `not_summarised` (priced, without a "
        "summary under the current rule) or `not_priced` (a re-run queued or running included)."
    )
    mean_bike_price: OptionalNumberResource | None = Field(
        description="At a `priced` point, the slot's ride-weighted mean bike price (its value "
        "null over no ride); null at the others."
    )

    @classmethod
    def from_domain(cls, item: DayLinePoint) -> "DayLinePointResource":
        return cls(
            slot=item.slot,
            is_last=item.is_last,
            state=item.state,
            mean_bike_price=None
            if item.mean_bike_price is None
            else OptionalNumberResource.from_domain(item.mean_bike_price),
        )


class ComparedVersionResource(BaseModel):
    id: str
    letter: str
    name: str
    origin: Literal["one_period", "day"]
    day: PricingDayResource
    date: OptionalDate = Field(description="The version's date; null when it has none.")
    goals: dict[str, NumberResource] = Field(
        description="The eight goals of the version, keyed by goal name."
    )
    slot_present: bool = Field(description="True when the time compared is a slot of its day.")
    slot_state: Literal["priced", "not_priced"] | None = Field(
        description="Whether that slot is priced; null when the time is not a slot of its day."
    )
    slot_level: int | None = Field(
        description="That slot's demand level, in percent; null when the time is not a slot."
    )
    nearest_slots: NearestSlotsResource
    day_line: list[DayLinePointResource] = Field(description="Every slot of its day, in order.")
    package: PackageResource | None = Field(description="Null when not priced at the slot.")
    simulations: list[ComparedSimulationResource] = Field(
        description="`model_prices`, then `flat`; empty when not priced at the slot."
    )
    model_split: dict[str, NumberResource] | None = Field(
        description="Null when not priced at the slot."
    )
    flat_reference: str | None = Field(
        description="The `id` of its entry in `flat_references`; null when not priced at the slot."
    )
    solve_key: str | None = Field(description="Null when not priced at the slot.")

    @classmethod
    def from_domain(cls, item: VersionAtSlot) -> "ComparedVersionResource":
        version, view = item.version, item.view
        day = version.day
        return cls(
            id=version.id,
            letter=version.letter,
            name=version.name,
            origin=version.origin,
            day=PricingDayResource(
                date=None if day is None else day.date,
                from_="" if day is None else day.from_,
                to="" if day is None else day.to,
                every=0 if day is None else day.every,
            ),
            date=item.date,
            goals=_numbers(goal_numbers(version.goals)),
            slot_present=item.slot_present,
            slot_state=item.slot_state,
            slot_level=item.slot_level,
            nearest_slots=NearestSlotsResource(
                before=item.nearest_slots.before, after=item.nearest_slots.after
            ),
            day_line=[DayLinePointResource.from_domain(point) for point in item.day_line],
            package=None
            if view is None
            else PackageResource(fingerprint=view.package_fingerprint, commit=view.package_commit),
            simulations=[]
            if view is None
            else [
                ComparedSimulationResource(
                    price_scheme=sim.link.price_scheme,
                    simulation_key=sim.link.simulation_key,
                    rule_id=sim.link.rule_id,
                    rule_version=sim.link.rule_version,
                    rule_parameters=dict(sim.summary.rule_parameters),
                    rule_current=sim.rule_current,
                )
                for sim in view.result.simulations
            ],
            model_split=None if view is None else _numbers(view.result.model_split),
            flat_reference=None if view is None else view.flat_reference,
            solve_key=None if view is None else view.result.provenance.solve_key,
        )


class FlatReferenceResource(BaseModel):
    id: str = Field(
        description="The flat column's id: its flat simulation's key and its cost of one ride."
    )
    simulation_key: str = Field(
        description="The stored flat simulation it reads; two references may share one."
    )
    letters: list[str] = Field(description="The versions this flat column serves.")
    values: dict[str, NumberResource]
    cost_bike_chf: NumberResource = Field(
        description="The cost of one ride its simulated profit is computed with."
    )
    rule_id: str
    rule_version: int
    rule_parameters: dict[str, float]
    rule_current: bool

    @classmethod
    def from_domain(cls, item: FlatReference) -> "FlatReferenceResource":
        return cls(
            id=item.id,
            simulation_key=item.simulation_key,
            letters=list(item.letters),
            values=_numbers(item.values),
            cost_bike_chf=NumberResource.from_domain(item.cost_bike_chf),
            rule_id=item.rule_id,
            rule_version=item.rule_version,
            rule_parameters=dict(item.rule_parameters),
            rule_current=item.rule_current,
        )


def _optional_numbers(
    items: Mapping[str, DomainNumber | None],
) -> "dict[str, NumberResource | None]":
    return {name: _number(item) for name, item in items.items()}


class ComparisonRowResource(BaseModel):
    key: str = Field(description="A stable key; the screen owns the label.")
    values: dict[str, NumberResource | None] = Field(
        description="Per version letter; null when the version has no value."
    )
    changes: dict[str, NumberResource | None] = Field(
        description="Simulated group only: the model's prices minus the flat simulation."
    )
    flats: dict[str, NumberResource | None] = Field(
        description="Simulated group only: the value per flat reference id."
    )
    best: list[str] = Field(description="The letters with the best value; empty when none.")

    @classmethod
    def from_domain(cls, item: ComparisonRow) -> "ComparisonRowResource":
        return cls(
            key=item.key,
            values=_optional_numbers(item.values),
            changes=_optional_numbers(item.changes),
            flats=_optional_numbers(item.flats),
            best=list(item.best),
        )


class ComparisonGroupResource(BaseModel):
    name: Literal["simulated", "model", "derived", "goals_that_differ", "solver"]
    rows: list[ComparisonRowResource]

    @classmethod
    def from_domain(cls, item: ComparisonGroup) -> "ComparisonGroupResource":
        return cls(
            name=item.name,
            rows=[ComparisonRowResource.from_domain(row) for row in item.rows],
        )


class PairDifferenceResource(BaseModel):
    origin_hub: str
    destination_hub: str
    mean_price_a: NumberResource
    mean_price_b: NumberResource
    price_difference: NumberResource
    travellers_a: NumberResource
    travellers_b: NumberResource
    travellers_difference: NumberResource

    @classmethod
    def from_domain(cls, item: PairDifference) -> "PairDifferenceResource":
        return cls(
            origin_hub=item.origin_hub,
            destination_hub=item.destination_hub,
            mean_price_a=NumberResource.from_domain(item.mean_price_a),
            mean_price_b=NumberResource.from_domain(item.mean_price_b),
            price_difference=NumberResource.from_domain(item.price_difference),
            travellers_a=NumberResource.from_domain(item.travellers_a),
            travellers_b=NumberResource.from_domain(item.travellers_b),
            travellers_difference=NumberResource.from_domain(item.travellers_difference),
        )


class PairDifferences(BaseModel):
    a: str | None = Field(
        description="The letter of the version before the last priced at the slot; null, with "
        "`b`, when fewer than two versions are priced there."
    )
    b: str | None = Field(
        description="The letter of the last version priced at the slot; differences are `b` "
        "minus `a`."
    )
    pairs: list[PairDifferenceResource]


class HubDifferenceResource(BaseModel):
    hub_id: str
    mean_price_a: NumberResource | None
    mean_price_b: NumberResource | None
    price_difference: NumberResource | None
    price_b_minus_flat: NumberResource | None = Field(
        description="The mean bike price of `b` minus `b`'s flat price per ride."
    )
    rides_starting_a: NumberResource | None
    rides_starting_b: NumberResource | None
    rides_starting_difference: NumberResource | None

    @classmethod
    def from_domain(cls, item: HubDifference) -> "HubDifferenceResource":
        return cls(
            hub_id=item.hub_id,
            mean_price_a=_number(item.mean_price_a),
            mean_price_b=_number(item.mean_price_b),
            price_difference=_number(item.price_difference),
            price_b_minus_flat=_number(item.price_b_minus_flat),
            rides_starting_a=_number(item.rides_starting_a),
            rides_starting_b=_number(item.rides_starting_b),
            rides_starting_difference=_number(item.rides_starting_difference),
        )


class ComparisonResponse(SlotSelection):
    instance_version: ComparisonInstanceVersion
    versions: list[ComparedVersionResource] = Field(
        description="Every compared version, in letter order, each at the slot compared."
    )
    flat_references: list[FlatReferenceResource] = Field(
        description="Of the versions priced at the slot."
    )
    groups: list[ComparisonGroupResource] = Field(
        description="`simulated`, `model`, `derived`, `goals_that_differ`, `solver`, over the "
        "versions priced at the slot; empty when none is."
    )
    pair_differences: PairDifferences
    hub_differences: list[HubDifferenceResource]
    identical_solves: list[list[str]] = Field(
        description="Letters of versions whose result is the same stored solve; empty when none."
    )

    @classmethod
    def from_domain(cls, item: Comparison) -> "ComparisonResponse":
        return cls(
            instance_version=ComparisonInstanceVersion(
                id=item.instance_version_id, name=item.instance_version_name
            ),
            **slot_selection(item.slot, item.date),
            versions=[ComparedVersionResource.from_domain(version) for version in item.at_slot],
            flat_references=[
                FlatReferenceResource.from_domain(ref) for ref in item.flat_references
            ],
            groups=[ComparisonGroupResource.from_domain(group) for group in item.groups],
            pair_differences=PairDifferences(
                a=None if item.pair_difference_letters is None else item.pair_difference_letters[0],
                b=None if item.pair_difference_letters is None else item.pair_difference_letters[1],
                pairs=[PairDifferenceResource.from_domain(pair) for pair in item.pair_differences],
            ),
            hub_differences=[
                HubDifferenceResource.from_domain(hub) for hub in item.hub_differences
            ],
            identical_solves=[list(letters) for letters in item.identical_solves],
        )


class QuotedPointResource(BaseModel):
    status: Literal["matched", "outside_zone", "no_hub_here"] = Field(
        description="`matched` to a hub, `outside_zone` of the study circle, or `no_hub_here`: "
        "farther than 300 m from every hub outline."
    )
    hub_id: str | None = Field(description="The hub with the nearest centre; set when matched.")
    hub_name: str | None
    nearest_stop_name: str | None = Field(description="The stop nearest to the point.")
    distance_to_hub_centre_m: NumberResource | None
    nearest_hub_id: str | None = Field(
        description="The hub with the nearest outline; set on `no_hub_here`."
    )
    distance_from_outline_m: NumberResource | None = Field(description="Set on `no_hub_here`.")

    @classmethod
    def from_domain(cls, item: QuotedPoint) -> "QuotedPointResource":
        return cls(
            status=item.status,
            hub_id=item.hub_id,
            hub_name=item.hub_name,
            nearest_stop_name=item.nearest_stop_name,
            distance_to_hub_centre_m=_number(item.distance_to_hub_centre_m),
            nearest_hub_id=item.nearest_hub_id,
            distance_from_outline_m=_number(item.distance_from_outline_m),
        )


class QuotedHubResource(BaseModel):
    hub_id: str
    hub_name: str

    @classmethod
    def from_domain(cls, item: QuotedHub) -> "QuotedHubResource":
        return cls(hub_id=item.hub_id, hub_name=item.hub_name)


class QuotedLegResource(BaseModel):
    mode: str
    line: str | None
    from_name: str | None
    to_name: str | None
    duration_s: NumberResource

    @classmethod
    def from_domain(cls, item: QuotedLeg) -> "QuotedLegResource":
        return cls(
            mode=item.mode,
            line=item.line,
            from_name=item.from_name,
            to_name=item.to_name,
            duration_s=NumberResource.from_domain(item.duration_s),
        )


class QuotedOptionResource(BaseModel):
    arc_id: str
    mode: Literal["pt_bike", "pt_only", "car"]
    bike_legs: NumberResource
    bike_price: NumberResource | None = Field(description="Per bike ride; PT + bike only.")
    pt_fare: NumberResource | None
    car_parking_fee: NumberResource | None
    car_cost: NumberResource | None
    price: NumberResource = Field(description="The total, from the one price function.")
    duration_s: NumberResource
    transfers: NumberResource
    legs: list[QuotedLegResource]
    flow: NumberResource | None = Field(description="The model's flow on the option.")
    most_taken: bool = Field(description="The option with the largest flow within its mode.")

    @classmethod
    def from_domain(cls, item: QuotedOption) -> "QuotedOptionResource":
        return cls(
            arc_id=item.arc_id,
            mode=item.mode,
            bike_legs=NumberResource.from_domain(item.bike_legs),
            bike_price=_number(item.bike_price),
            pt_fare=_number(item.pt_fare),
            car_parking_fee=_number(item.car_parking_fee),
            car_cost=_number(item.car_cost),
            price=NumberResource.from_domain(item.price),
            duration_s=NumberResource.from_domain(item.duration_s),
            transfers=NumberResource.from_domain(item.transfers),
            legs=[QuotedLegResource.from_domain(leg) for leg in item.legs],
            flow=_number(item.flow),
            most_taken=item.most_taken,
        )


class TripQuoteResponse(SlotSelection):
    status: Literal[
        "one_point",
        "outside_zone",
        "no_hub_here",
        "same_hub",
        "under_minimum_distance",
        "no_route",
        "removed_by_quality_check",
        "no_bike_option",
        "priced",
    ] = Field(description="The first that applies, in this order.")
    from_point: QuotedPointResource | None = Field(description="Point A; null when not given.")
    to_point: QuotedPointResource | None = Field(description="Point B; null when not given.")
    origin_hub: QuotedHubResource | None
    destination_hub: QuotedHubResource | None
    min_trip_distance_m: NumberResource | None = Field(
        description="Set on `under_minimum_distance`."
    )
    no_car_option: bool | None = Field(
        description="True when the pair has no car option; set on `priced` and `no_bike_option`."
    )
    options: list[QuotedOptionResource] = Field(
        description="On `priced` and `no_bike_option`: by mode (PT + bike, PT alone, car), then "
        "arc id."
    )

    @classmethod
    def from_domain(cls, item: TripQuote) -> "TripQuoteResponse":
        return cls(
            **slot_selection(item.slot, item.date),
            status=item.status,
            from_point=None
            if item.from_point is None
            else QuotedPointResource.from_domain(item.from_point),
            to_point=None
            if item.to_point is None
            else QuotedPointResource.from_domain(item.to_point),
            origin_hub=None
            if item.origin_hub is None
            else QuotedHubResource.from_domain(item.origin_hub),
            destination_hub=None
            if item.destination_hub is None
            else QuotedHubResource.from_domain(item.destination_hub),
            min_trip_distance_m=_number(item.min_trip_distance_m),
            no_car_option=item.no_car_option,
            options=[QuotedOptionResource.from_domain(option) for option in item.options],
        )


class DaySlotQuoteResponse(BaseModel):
    slot: str = Field(description="The slot's time, `HHMM`.")
    is_last: bool = Field(description="True for the last slot of the day.")
    state: Literal["priced", "no_bike_option", "not_priced"] = Field(
        description="`not_priced`: the slot is not priced; `no_bike_option`: it is priced and "
        "the pair has no offered PT + bike option at it (no route at that slot, removed by the "
        "quality check, or none offered by the solve); else `priced`."
    )
    price: NumberResource | None = Field(
        description="On `priced`: the trip price of the cheapest offered PT + bike option (bike "
        "legs x the model's bike price + the version's fare), from the price function of "
        "`/trip-quotes`; null otherwise."
    )
    cheapest: bool = Field(
        description="True on every `priced` slot whose price, rounded to 0.01 CHF, equals the "
        "lowest of the row."
    )


class TripDayQuoteResponse(BaseModel):
    date: OptionalDate = Field(description="The pricing version's date; null when it has none.")
    status: Literal[
        "one_point",
        "outside_zone",
        "no_hub_here",
        "same_hub",
        "under_minimum_distance",
        "hub_pair",
    ] = Field(
        description="The first slot-independent status of `/trip-quotes` that applies, or "
        "`hub_pair` when both points match two hubs at or above the minimum trip distance."
    )
    from_point: QuotedPointResource | None = Field(description="Point A; null when not given.")
    to_point: QuotedPointResource | None = Field(description="Point B; null when not given.")
    origin_hub: QuotedHubResource | None
    destination_hub: QuotedHubResource | None
    min_trip_distance_m: NumberResource | None = Field(
        description="Set on `under_minimum_distance`."
    )
    slots: list[DaySlotQuoteResponse] = Field(
        description="On `hub_pair`: every slot of the version in time order; empty otherwise."
    )

    @classmethod
    def from_domain(cls, item: TripDayQuote) -> "TripDayQuoteResponse":
        return cls(
            date=item.date,
            status=item.status,
            from_point=None
            if item.from_point is None
            else QuotedPointResource.from_domain(item.from_point),
            to_point=None
            if item.to_point is None
            else QuotedPointResource.from_domain(item.to_point),
            origin_hub=None
            if item.origin_hub is None
            else QuotedHubResource.from_domain(item.origin_hub),
            destination_hub=None
            if item.destination_hub is None
            else QuotedHubResource.from_domain(item.destination_hub),
            min_trip_distance_m=_number(item.min_trip_distance_m),
            slots=[
                DaySlotQuoteResponse(
                    slot=slot.slot,
                    is_last=slot.is_last,
                    state=slot.state,
                    price=_number(slot.price),
                    cheapest=slot.cheapest,
                )
                for slot in item.slots
            ],
        )


class PlaceNameLine(BaseModel):
    name: str
    kind: Literal["stop", "bike_station"]
    hub_id: str
    lat: float
    lon: float

    @classmethod
    def from_domain(cls, item: PlaceLine) -> "PlaceNameLine":
        return cls(name=item.name, kind=item.kind, hub_id=item.hub_id, lat=item.lat, lon=item.lon)


class PlaceNameList(BaseModel):
    items: list[PlaceNameLine] = Field(
        description="At most 10; names that start with the text first, then alphabetical."
    )


class LineStringResource(BaseModel):
    type: Literal["LineString"]
    coordinates: list[list[float]] = Field(description="`[lon, lat]` positions.")


class RouteOptionLegResource(BaseModel):
    mode: str
    line: str | None
    from_name: str | None
    to_name: str | None
    duration_s: NumberResource
    line_kind: Literal["street_path", "timetable_shape", "straight_line"]
    geometry: LineStringResource | None = Field(description="Null when the leg has none stored.")

    @classmethod
    def from_domain(cls, item: RouteOptionLeg) -> "RouteOptionLegResource":
        return cls(
            mode=item.mode,
            line=item.line,
            from_name=item.from_name,
            to_name=item.to_name,
            duration_s=NumberResource.from_domain(item.duration_s),
            line_kind=item.line_kind,
            geometry=None
            if item.geometry is None
            else LineStringResource.model_validate(item.geometry),
        )


class RouteOptionItem(BaseModel):
    arc_id: str
    mode: Literal["pt_bike", "pt_only", "car"]
    duration_s: NumberResource
    transfers: NumberResource
    bike_legs: NumberResource
    legs: list[RouteOptionLegResource]

    @classmethod
    def from_domain(cls, item: RouteOptionView) -> "RouteOptionItem":
        return cls(
            arc_id=item.arc_id,
            mode=item.mode,
            duration_s=NumberResource.from_domain(item.duration_s),
            transfers=NumberResource.from_domain(item.transfers),
            bike_legs=NumberResource.from_domain(item.bike_legs),
            legs=[RouteOptionLegResource.from_domain(leg) for leg in item.legs],
        )


class RouteOptionList(SlotSelection):
    items: list[RouteOptionItem] = Field(description="Ordered by arc id.")
    bus_shapes: bool = Field(
        description="False when the city data set recorded `bus_shapes = none`."
    )

    @classmethod
    def from_domain(cls, item: RouteOptions) -> "RouteOptionList":
        return cls(
            **slot_selection(item.slot, item.date),
            items=[RouteOptionItem.from_domain(option) for option in item.items],
            bus_shapes=item.bus_shapes,
        )
