"""Pricing versions: the goals of one built instance version, saved under a letter."""

import re
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, replace
from datetime import date, datetime
from typing import Literal

from pricing_demo.domain.city_instances import Number, VersionStatus
from pricing_demo.domain.day_grid import day_grid
from pricing_demo.domain.errors import DomainError
from pricing_demo.domain.runs import RunState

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

_RUN_STATES: dict[RunState, PricingState] = {
    RunState.QUEUED: "queued",
    RunState.RUNNING: "running",
    RunState.FAILED: "failed",
    RunState.CANCELLED: "cancelled",
    RunState.SUCCEEDED: "result",
}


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
    """The version is sealed and its last run succeeded: its result exists."""

    def __init__(self, version_id: str) -> None:
        self.version_id = version_id
        super().__init__(f"The pricing version {version_id} already has its result.")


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


class DayRunNotAvailable(DomainError):
    """Until the day run exists, a pricing run prices only a day of one slot at the routing
    moment of the data set."""

    def __init__(self, version_id: str) -> None:
        self.version_id = version_id
        super().__init__(
            f"The pricing version {version_id} has a day other than one slot at the routing "
            "moment of its data set: a run of such a day is not available yet."
        )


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


class SealedWithoutRun(DomainError):
    """A sealed pricing version always has a run: sealing and queueing are one transaction."""

    def __init__(self, version_id: str) -> None:
        self.version_id = version_id
        super().__init__(f"The pricing version {version_id} is sealed and has no run.")


@dataclass(frozen=True)
class PricingGoals:
    """The eight values of a pricing version. Whatever was sent is kept: a value that breaks a
    rule is reported by `check_pricing_rules`, never corrected."""

    cost_bike_chf: Number
    lowest_price_chf: Number
    ridership_weight: Number
    station_balance_weight: Number
    pt_fare_chf: Number
    car_parking_fee_chf: Number
    max_displayed_options: Number
    flat_price_per_ride_chf: Number
    flat_price_kind: Literal["per_ride"] = "per_ride"

    def as_dict(self) -> dict[str, Number]:
        return {name: getattr(self, name) for name in GOAL_NAMES}

    def replacing(self, changes: dict[str, Number]) -> "PricingGoals":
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


@dataclass(frozen=True)
class PricingVersionSummary:
    """A version with the state of its last run, as the list shows it."""

    version: PricingVersion
    state: PricingState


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
    """The four goals start from the defaults; the fare, parking fee, options shown and flat
    price are kept from the last sealed pricing version of the instance version."""
    cost, lowest, ridership, balance = DEFAULT_GOALS
    if previous_sealed is None:
        fare, parking, options, flat = FALLBACK_KEPT
    else:
        fare = previous_sealed.pt_fare_chf
        parking = previous_sealed.car_parking_fee_chf
        options = previous_sealed.max_displayed_options
        flat = previous_sealed.flat_price_per_ride_chf
    return PricingGoals(cost, lowest, ridership, balance, fare, parking, options, flat)


def duplicated_goals(source: PricingGoals) -> PricingGoals:
    return replace(source)


def pricing_version_state(
    status: VersionStatus, last_run_state: RunState | None, version_id: str
) -> PricingState:
    if status == "draft":
        return "draft"
    if last_run_state is None:
        raise SealedWithoutRun(version_id)
    return _RUN_STATES[last_run_state]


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
