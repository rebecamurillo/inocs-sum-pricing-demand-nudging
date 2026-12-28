"""Pricing versions: the goals of one built instance version, saved under a letter."""

import re
from collections.abc import Callable, Collection, Mapping, Sequence
from dataclasses import dataclass, replace
from datetime import date, datetime
from typing import Literal

from pricing_demo.domain.city_instances import Number, VersionStatus
from pricing_demo.domain.day_grid import day_grid
from pricing_demo.domain.day_runs import RUN_CANCELLED, slot_groups, slot_state
from pricing_demo.domain.errors import DomainError
from pricing_demo.domain.runs import Run, RunState, RunStep, StepState
from pricing_demo.domain.slot_states import MergedSlot, day_run_of, merged_slots

# The package's `OptimizerParams` defaults (cost, lowest price, ridership weight, station
# balance weight), provisional until the author answers follow-up Q-17.
DEFAULT_GOALS: tuple[Number, Number, Number, Number] = (0.60, 0.60, 8.0, 0.5)
# What a first pricing version keeps: fare, parking fee, options shown, flat price per ride.
FALLBACK_KEPT: tuple[Number, Number, Number, Number] = (2.0, 2.8, 10, 1.00)

# The day a draft starts with, and the rules of a slot's demand level in percent of the
# baseline (ARCHITECTURE.md § 3.2, § 5).
DEFAULT_LEVEL = 100
DEFAULT_EVERY_MIN = 60
DEFAULT_FROM = "0600"
DEFAULT_TO = "1800"
LEVEL_MIN, LEVEL_MAX, LEVEL_STEP = 10, 300, 10
# `from` and `to` lie on the 15-min grid of a day: 00:00 … 23:45. ASCII digits only (`\d`
# would also take other scripts' digits, which `int()` reads).
_QUARTER_HOUR = re.compile(r"([01][0-9]|2[0-3])(00|15|30|45)")

_LevelAt = Callable[[str], int]

PricingState = Literal["draft", "queued", "running", "failed", "cancelled", "result"]
# `one_period`: a version that priced the one period before days existed, migrated to a
# one-slot day; `day`: a version set up as a day.
Origin = Literal["one_period", "day"]
ORIGINS: tuple[Origin, ...] = ("one_period", "day")

# The start stock of a version's slots (`domain/start_stock.py`, ARCHITECTURE.md § 3.2): each
# slot from its seeded draw, or each slot after the first from the bikes the previous slot
# left; the seeded stock is multiplied by the scale, 1 to 2. Set by `play-data`; the Lab does
# not show them.
StockRule = Literal["seeded", "chained-stock"]
SEEDED: StockRule = "seeded"
CHAINED: StockRule = "chained-stock"
STOCK_RULES: tuple[StockRule, ...] = (SEEDED, CHAINED)
STOCK_SCALE_MIN, STOCK_SCALE_MAX = 1, 2
DEFAULT_STOCK_SCALE: Number = 1


class PricingVersionNotFound(DomainError):
    def __init__(self, version_id: str) -> None:
        self.version_id = version_id
        super().__init__(f"There is no pricing version {version_id}.")


class InstanceNotBuilt(DomainError):
    def __init__(self, instance_version_id: str) -> None:
        self.instance_version_id = instance_version_id
        super().__init__(
            f"The instance version {instance_version_id} is not built: "
            "a pricing version needs a successful build."
        )


class UnknownBasedOn(DomainError):
    def __init__(self, based_on_id: str) -> None:
        self.based_on_id = based_on_id
        super().__init__(f"{based_on_id} is not a pricing version of the same instance version.")


class HasPricingVersions(DomainError):
    def __init__(self, pricing_version_ids: list[str]) -> None:
        self.pricing_version_ids = tuple(pricing_version_ids)
        super().__init__(
            f"{len(self.pricing_version_ids)} pricing version(s) belong to it: "
            f"{', '.join(self.pricing_version_ids)}."
        )


class AlreadyRun(DomainError):
    """The version is sealed and has a day run (or was priced as one period): a slot is run
    again alone, never the day."""

    def __init__(self, version_id: str) -> None:
        self.version_id = version_id
        super().__init__(f"The pricing version {version_id} already has its day run.")


class NoDayRun(DomainError):
    """A slot is run again only on a sealed version whose day run has ended."""

    def __init__(self, version_id: str, slot: str | None = None) -> None:
        self.version_id = version_id
        self.slot = slot
        super().__init__(f"The pricing version {version_id} has no ended day run.")


class DateNotServed(DomainError):
    """The version's day run failed because the trip planner does not serve its date: no slot
    of that day can run on it."""

    def __init__(self, version_id: str, slot: str | None = None) -> None:
        self.version_id = version_id
        self.slot = slot
        super().__init__(
            f"The day run of the pricing version {version_id} failed: the trip planner does not "
            "serve its date."
        )


class SlotPriced(DomainError):
    """The slot already has its solve and both simulations."""

    def __init__(self, version_id: str, slot: str) -> None:
        self.version_id = version_id
        self.slot = slot
        super().__init__(f"The slot {slot} of the pricing version {version_id} is priced.")


class GraphChanged(DomainError):
    """The trip planner's graph is not the one the version's day run recorded (or none is
    known): a slot run again on it would be priced on another graph."""

    def __init__(self, version_id: str, slot: str | None = None) -> None:
        self.version_id = version_id
        self.slot = slot
        super().__init__(
            f"The trip planner's graph is not the one the day run of {version_id} used."
        )


class AllSlotsPriced(DomainError):
    """Every slot of the version is priced: no slot is left to run again."""

    def __init__(self, version_id: str) -> None:
        self.version_id = version_id
        super().__init__(f"Every slot of the pricing version {version_id} is priced.")


class NoResult(DomainError):
    """The version has no succeeded pricing run: there is nothing to simulate again."""

    def __init__(self, version_id: str) -> None:
        self.version_id = version_id
        super().__init__(f"The pricing version {version_id} has no result yet.")


class ResultNotFound(DomainError):
    """A result route was asked for a version whose pricing run and both simulations have not
    all succeeded."""

    def __init__(self, version_id: str) -> None:
        self.version_id = version_id
        super().__init__(f"The pricing version {version_id} has no result yet.")


class IsShowcase(DomainError):
    """The version is the showcase: it cannot be deleted while it is marked."""

    def __init__(self, version_id: str) -> None:
        self.version_id = version_id
        super().__init__(f"The pricing version {version_id} is the showcase.")


class NoShowcase(DomainError):
    def __init__(self) -> None:
        super().__init__("No pricing version is marked as the showcase.")


class SimulationCurrent(DomainError):
    """Both schemes are already simulated with the rule the live worker uses."""

    def __init__(self, version_id: str) -> None:
        self.version_id = version_id
        super().__init__(
            f"The pricing version {version_id} is already simulated with the current rule."
        )


class DateNotSet(DomainError):
    """A day run needs the date of its day: the routes of each slot are asked on it."""

    def __init__(self, version_id: str) -> None:
        self.version_id = version_id
        super().__init__(f"The pricing version {version_id} has no date: a day run needs one.")


class NotOnePeriodShape(DomainError):
    """Only a sealed version whose day is one slot at the routing moment of its data set can
    take the origin `one_period`."""

    def __init__(self, version_id: str) -> None:
        self.version_id = version_id
        super().__init__(
            f"The pricing version {version_id} is not a sealed day of one slot at the routing "
            "moment of its data set."
        )


class TimeNotAllowed(DomainError):
    """A day's `from` or `to` is not an `HHMM` time on the 15-min grid of 00:00 … 23:45."""

    def __init__(self, field: Literal["from", "to"], value: str) -> None:
        self.field = field
        self.value = value
        super().__init__(
            f"{field.capitalize()} {value!r} is not a time of the day on the 15-min grid "
            "(0000 to 2345)."
        )


class SlotNotOnGrid(DomainError):
    """A level names a time that is not on the day's grid."""

    def __init__(self, time: str) -> None:
        self.time = time
        super().__init__(f"{time!r} is not a slot of the day's grid.")


class LevelNotAllowed(DomainError):
    """A slot's level is outside 10 to 300 % or not a multiple of 10."""

    def __init__(self, time: str, level: int) -> None:
        self.time = time
        self.level = level
        super().__init__(
            f"The level {level} of the slot {time} is not allowed: it is {LEVEL_MIN} to "
            f"{LEVEL_MAX} %, in steps of {LEVEL_STEP}."
        )


class DateNotOffered(DomainError):
    """The date is not among the dates the trip planner serves for the data set."""

    def __init__(self, day_date: date) -> None:
        self.date = day_date
        super().__init__(f"The date {day_date.isoformat()} is not among the dates offered.")


class StockRuleNotAllowed(DomainError):
    """A stock rule other than `seeded` and `chained-stock`."""

    def __init__(self, value: object) -> None:
        self.value = value
        super().__init__(
            f"The stock rule {value!r} is not allowed: it is {SEEDED!r} or {CHAINED!r}."
        )


class StockScaleNotAllowed(DomainError):
    """A stock scale that is not a number from 1 to 2."""

    def __init__(self, value: object) -> None:
        self.value = value
        super().__init__(
            f"The stock scale {value!r} is not allowed: it is "
            f"{STOCK_SCALE_MIN} to {STOCK_SCALE_MAX}."
        )


@dataclass(frozen=True)
class PricingGoals:
    """The eight values of a pricing version, and the optional integrated bike + public
    transport fare (None: the public transport fare applies to bike + PT trips, as the
    package's `pt_price_intermodal=None` does). Whatever was sent is kept: a value that breaks
    a rule is reported by `check_pricing_rules`, never corrected."""

    cost_bike_chf: Number
    lowest_price_chf: Number
    ridership_weight: Number
    station_balance_weight: Number
    pt_fare_chf: Number
    car_parking_fee_chf: Number
    max_displayed_options: Number
    flat_price_per_ride_chf: Number
    flat_price_kind: Literal["per_ride"] = "per_ride"
    # Out of `GOAL_NAMES`: optional, and read by the solver and the simulation only when set.
    pt_fare_intermodal_chf: Number | None = None

    def as_dict(self) -> dict[str, Number]:
        return {name: getattr(self, name) for name in GOAL_NAMES}

    def intermodal_fare(self) -> float | None:
        """The integrated fare as a float, None when the PT fare applies to bike + PT trips."""
        value = self.pt_fare_intermodal_chf
        return None if value is None else float(value)

    def replacing(self, changes: Mapping[str, Number | None]) -> "PricingGoals":
        return replace(self, **changes)  # type: ignore[arg-type]


GOAL_NAMES = (
    "cost_bike_chf",
    "lowest_price_chf",
    "ridership_weight",
    "station_balance_weight",
    "pt_fare_chf",
    "car_parking_fee_chf",
    "max_displayed_options",
    "flat_price_per_ride_chf",
)

# The optional goal: the fare of a bike + public transport trip, None when the PT fare applies.
INTERMODAL_FARE = "pt_fare_intermodal_chf"


@dataclass(frozen=True)
class VersionDay:
    """The day of a pricing version: its date (None until it is set), the first and last slot
    times (`HHMM`) and the minutes between two slots."""

    date: date | None
    from_: str
    to: str
    every: int


@dataclass(frozen=True)
class Slot:
    """One slot of a pricing version: its id `{pricing version}.{HHMM}`, its time, its demand
    level in percent and whether it is the last of the day."""

    id: str
    time: str
    level: int
    is_last: bool


@dataclass(frozen=True)
class DraftSlot:
    time: str
    level: int
    is_last: bool


@dataclass(frozen=True)
class DraftDay:
    """The day a new draft is stored with, its slots computed by the caller."""

    date: date | None
    from_: str
    to: str
    every: int
    slots: tuple[DraftSlot, ...]


@dataclass(frozen=True)
class PricingVersion:
    id: str
    instance_version_id: str
    letter: str
    name: str
    status: VersionStatus
    based_on_id: str | None
    goals: PricingGoals
    created_at: datetime
    sealed_at: datetime | None = None
    # The sealed version whose fare, parking fee, options shown and flat price this draft kept;
    # None when it started from the fallback values or that version was deleted.
    kept_from_id: str | None = None
    origin: Origin = "day"
    day: VersionDay | None = None
    stock_rule: StockRule = SEEDED
    stock_scale: Number = DEFAULT_STOCK_SCALE


@dataclass(frozen=True)
class VersionState:
    """A version's state with its counts: `queue_position` only when `queued`, `slots_ended`
    only when `running`."""

    state: PricingState
    queue_position: int | None
    slots_ended: int | None
    slots_priced: int
    slots_total: int


@dataclass(frozen=True)
class PricingVersionSummary:
    """A version with its state (`version_state`), as the list shows it."""

    version: PricingVersion
    version_state: VersionState

    @property
    def state(self) -> PricingState:
        return self.version_state.state


def pricing_letter(index: int) -> str:
    """0 -> A, 25 -> Z, 26 -> AA, 27 -> AB (spreadsheet order)."""
    letters = ""
    number = index + 1
    while number > 0:
        number, rest = divmod(number - 1, 26)
        letters = chr(ord("A") + rest) + letters
    return letters


def pricing_version_id(instance_version_id: str, letter: str) -> str:
    return f"{instance_version_id}.{letter}"


def instance_version_of(pricing_version_id: str) -> str:
    """`geneva-3km.v1.B` -> `geneva-3km.v1` (ids are dotted slugs, ARCHITECTURE.md 5.1)."""
    return pricing_version_id.rsplit(".", 1)[0]


def city_instance_of(instance_version_id: str) -> str:
    """`geneva-3km.v1` -> `geneva-3km`."""
    return instance_version_id.rsplit(".", 1)[0]


def new_draft_goals(previous_sealed: PricingGoals | None) -> PricingGoals:
    """The four goals start from the defaults; the fare, the integrated fare, parking fee,
    options shown and flat price are kept from the last sealed pricing version of the instance
    version."""
    cost, lowest, ridership, balance = DEFAULT_GOALS
    intermodal: Number | None = None
    if previous_sealed is None:
        fare, parking, options, flat = FALLBACK_KEPT
    else:
        fare = previous_sealed.pt_fare_chf
        parking = previous_sealed.car_parking_fee_chf
        options = previous_sealed.max_displayed_options
        flat = previous_sealed.flat_price_per_ride_chf
        intermodal = previous_sealed.pt_fare_intermodal_chf
    return PricingGoals(
        cost,
        lowest,
        ridership,
        balance,
        fare,
        parking,
        options,
        flat,
        pt_fare_intermodal_chf=intermodal,
    )


def duplicated_goals(source: PricingGoals) -> PricingGoals:
    return replace(source)


def draft_state(slots_total: int) -> VersionState:
    return VersionState("draft", None, None, 0, slots_total)


def _slot_ended(steps: Sequence[RunStep], run_state: RunState) -> bool:
    """A slot ended when it is done, or failed by a step whose code is not `run_cancelled` (the
    slot a cancel stopped has not ended); a failed slot with no failed step has ended."""
    found = slot_state(steps, run_state).state
    if found == "done":
        return True
    if found != "failed":
        return False
    failed = next((item for item in steps if item.state is StepState.FAILED), None)
    return failed is None or failed.failure_code != RUN_CANCELLED


def _ended_slots(day_run: Run) -> int:
    groups = slot_groups([item for item in day_run.steps if item.slot is not None])
    return sum(1 for group in groups if _slot_ended(group, day_run.state))


def version_state(
    status: VersionStatus,
    day_run: Run | None,
    slots: Sequence[MergedSlot],
    active: Run | None,
    queue_position: int | None,
) -> VersionState:
    """The version's state from its day run, its merged slots and its active run, the first
    rule that holds: `draft`; `queued` or `running` while its day run is; `result` when a slot
    is priced; `cancelled` when it has no day run or its day run was cancelled before any of
    its own slots ended; `failed`. Slot re-runs never enter the last two rules.
    `queue_position` is the active run's place in the queue."""
    total = len(slots)
    priced = sum(1 for item in slots if item.priced)
    if status == "draft":
        return draft_state(total)
    if day_run is not None and day_run.state is RunState.QUEUED:
        position = queue_position if active is not None and active.id == day_run.id else None
        return VersionState("queued", position, None, priced, total)
    if day_run is not None and day_run.state is RunState.RUNNING:
        return VersionState("running", None, _ended_slots(day_run), priced, total)
    if priced > 0:
        return VersionState("result", None, None, priced, total)
    if day_run is None or (day_run.state is RunState.CANCELLED and _ended_slots(day_run) == 0):
        return VersionState("cancelled", None, None, 0, total)
    return VersionState("failed", None, None, 0, total)


def state_of_version(
    status: VersionStatus,
    slot_ids: Sequence[str],
    runs: Sequence[Run],
    priced: Collection[str],
    queue_positions: Mapping[str, int],
) -> VersionState:
    """`version_state` from what an adapter reads: the version's slot ids, its pricing runs,
    its priced slots and the queue position of each queued run."""
    active = next((run for run in runs if run.state in (RunState.QUEUED, RunState.RUNNING)), None)
    return version_state(
        status,
        day_run_of(runs),
        merged_slots(slot_ids, runs, priced),
        active,
        None if active is None else queue_positions.get(active.id),
    )


def default_day() -> DraftDay:
    """The day a draft starts with: no date, 06:00 to 18:00 every hour, every slot at 100 %."""
    return _on_grid(None, DEFAULT_FROM, DEFAULT_TO, DEFAULT_EVERY_MIN, lambda _: DEFAULT_LEVEL)


def _on_grid(
    day_date: date | None, from_: str, to: str, every: int, level_at: _LevelAt
) -> DraftDay:
    grid = day_grid(from_, to, every)
    slots = tuple(DraftSlot(item.time, level_at(item.time), item.is_last) for item in grid)
    return DraftDay(day_date, from_, to, every, slots)


def _check_time(field: Literal["from", "to"], value: str) -> None:
    if not _QUARTER_HOUR.fullmatch(value):
        raise TimeNotAllowed(field, value)


def _level_allowed(level: int) -> bool:
    return LEVEL_MIN <= level <= LEVEL_MAX and level % LEVEL_STEP == 0


def next_day(
    current: DraftDay, day: VersionDay | None, levels: Mapping[str, int] | None
) -> DraftDay:
    """The day a save stores: `day` (or the current date, from, to and every when it is None),
    its slots derived by `day_grid`, each at its level in `levels` when given (100 when
    absent), else at the current level of that time (100 for a time new to the grid).

    The refusals come in this order, the first answering: `TimeNotAllowed` (`from`, then
    `to`; only when `day` is given), `EveryNotAllowed`, `ToNotAfterFrom`, `SlotNotOnGrid`,
    `LevelNotAllowed` (each naming the lowest time that breaks it)."""
    if day is not None:
        _check_time("from", day.from_)
        _check_time("to", day.to)
    chosen = day or VersionDay(current.date, current.from_, current.to, current.every)
    grid = {item.time for item in day_grid(chosen.from_, chosen.to, chosen.every)}
    if levels is not None:
        for time in sorted(levels):
            if time not in grid:
                raise SlotNotOnGrid(time)
        for time in sorted(levels):
            if not _level_allowed(levels[time]):
                raise LevelNotAllowed(time, levels[time])
        given = levels
        return _on_grid(
            chosen.date,
            chosen.from_,
            chosen.to,
            chosen.every,
            lambda time: given.get(time, DEFAULT_LEVEL),
        )
    stored = {item.time: item.level for item in current.slots}
    return _on_grid(
        chosen.date,
        chosen.from_,
        chosen.to,
        chosen.every,
        lambda time: stored.get(time, DEFAULT_LEVEL),
    )


def copied_day(source: PricingVersion, source_slots: Sequence[Slot]) -> DraftDay:
    """The day of a draft `based_on` the source: a version priced as one period gives the
    default day; a version set up as a day gives its day, its date and its slots' levels."""
    if source.origin == "one_period":
        return default_day()
    return draft_day_of(source, source_slots)


def draft_day_of(version: PricingVersion, slots: Sequence[Slot]) -> DraftDay:
    """A stored version's day with its slots, as a save starts from it."""
    if version.day is None:
        return default_day()
    day = version.day
    return DraftDay(
        day.date,
        day.from_,
        day.to,
        day.every,
        tuple(DraftSlot(item.time, item.level, item.is_last) for item in slots),
    )


def date_changed(current: date | None, requested: VersionDay | None) -> bool:
    """Whether a request sets the date to a non-null value other than `current`: only then are
    the dates offered read."""
    return requested is not None and requested.date is not None and requested.date != current
