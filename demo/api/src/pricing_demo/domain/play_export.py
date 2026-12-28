"""`play-export`: every figure of the Play bundle's core files, computed once from a set's stored
days (CAP-2, PA-6, PA-14, PA-16, story p2-2).

The use case reads the stored days and fills the input values below; this module turns them into
p2-1's documents (`domain/play_bundle.py`), never JSON. The SPEC's conventions bind every formula:

- Riders of 100 per step: `pt_bike` ÷ all x 100, unrounded. Over the day, each mode's share of
  all the day's travellers, rounded to whole numbers that sum to 100 by largest remainder;
  `totals.riders_of_100` is the share of `pt_bike`.
- The till: the simulation's bike revenue - bike rides x the ride cost (as `simulated_goals`).
- The mean bike price: the mean of carried offers' prices weighted by their travellers.
- The price against flat (G-11): the mean over the carried bike + PT travellers of (price paid -
  bike legs x flat price - the PT fare charged); it reads no flat-day figure.
- Over the day both means are weighted by each step's bike rides (F-191); a step with no carried
  bike ride has a "not applicable" gap (a `Figure` of value `None`) and weighs 0.
- A missing step (not priced, PI-5) is `None` in `steps` and absent from every total. The
  travellers, the till, the bike rides, the mean bike price and the shares read the day's own
  present steps; `net_change_vs_flat` and the price against flat read `steps_present`, the steps
  present in both the day and its flat day.

The flat days: `flat` is the flat simulation of the reference day's version; a day whose flat
simulation key differs from the reference day's is compared with its own flat day `flat-{id}`.
Pure: no I/O, no clock.
"""

import hashlib
import json
import math
from collections.abc import Collection, Iterable, Mapping, Sequence
from dataclasses import dataclass, fields, is_dataclass, replace

from pricing_demo.domain.city_datasets import city_name
from pricing_demo.domain.city_instances import Number
from pricing_demo.domain.errors import DomainError
from pricing_demo.domain.play_bundle import (
    Board,
    BoardCell,
    BoardDecision,
    BoardOption,
    BundleIndex,
    ByMode,
    City,
    CityFacts,
    Day,
    DayFile,
    DayFileStep,
    DayOffer,
    DayPair,
    Days,
    DayStep,
    DayTotals,
    EveningInputs,
    EveningStop,
    ExtraDay,
    Figure,
    Geometry,
    Hub,
    IndexEntry,
    Leg,
    Line,
    Manifest,
    Mode,
    MoreBikes,
    PairBlock,
    Pairs,
    PlayBundle,
    Producer,
    Provenance,
    QuietInputs,
    QuietStop,
    Source,
    Station,
    StationBikes,
    StationState,
    Stop,
    StopPair,
    TravellerInputs,
    TravellerStop,
    WhoPays,
    check_bundle,
    check_index,
)
from pricing_demo.domain.play_sets import PlayDay, PlaySet, days_of
from pricing_demo.domain.pricing_versions import CHAINED, DEFAULT_STOCK_SCALE
from pricing_demo.domain.read_model import (
    HubPairRow,
    HubRow,
    RouteOptionRow,
    StationBikesRow,
    StationRow,
)
from pricing_demo.domain.start_stock import CHAINED_STOCK_RULE, MORE_BIKES_RULE
from pricing_demo.domain.trip_quotes import hub_name, nearest_stop_name, quoted_leg

MODES: tuple[Mode, ...] = ("pt_bike", "pt_only", "car")
FLAT_DAY_ID = "flat"
# The evening stop is chosen among the steps from this time on.
EVENING_FROM = "1500"
LARGEST_REMAINDER_RULE = "largest-remainder"
CAR_COST_PER_KM_RULE = "car-cost-per-km v1"
BUNDLE_HASH_LENGTH = 12
# The sources of S-3's city facts (UX-SPEC.md § Screens S-3).
SOURCES: tuple[Source, ...] = (
    Source(
        "Donkey Republic, up to 30 minutes (operator's public price; "
        "PhD committee report, August 2025, p. 23)",
        None,
    ),
    Source(
        "Value used by the model (model's code; PhD committee report, August 2025, p. 21)",
        None,
    ),
    Source("Set in the Lab", None),
)


# -- errors ---------------------------------------------------------------------------------


class FlatKeysDiffer(DomainError):
    """Two days the export groups under one flat day have different flat keys at a step."""

    def __init__(self, day_a: str, day_b: str, step: str) -> None:
        self.day_a = day_a
        self.day_b = day_b
        self.step = step
        super().__init__(
            f"The days {day_a} and {day_b} share a flat day but their flat simulations differ "
            f"at {step}."
        )


class NoTravellerPair(DomainError):
    """No hub pair qualifies as the traveller's pair at the step."""

    def __init__(self, step: str) -> None:
        self.step = step
        super().__init__(
            f"At {step} no hub pair offers bike + PT, PT alone and the car with a carried "
            "bike + PT trip."
        )


class PlayDayNotStored(DomainError):
    """A day of the set has no finished version under the name of its current inputs."""

    def __init__(self, day_id: str, version_name: str) -> None:
        self.day_id = day_id
        self.version_name = version_name
        super().__init__(
            f"The day {day_id} has no finished pricing version named {version_name}: run "
            "play-data first."
        )


class PlayRunsReportMissing(DomainError):
    """The set's `runs.json` is missing or lacks a key the export reads."""

    def __init__(self, set_id: str, reason: str) -> None:
        self.set_id = set_id
        self.reason = reason
        super().__init__(f"The Play set {set_id} cannot be exported: {reason}.")


class PlayInstanceNotBuilt(DomainError):
    """No built instance version on the data set has the set's parameters."""

    def __init__(self, set_id: str, dataset_id: str) -> None:
        self.set_id = set_id
        self.dataset_id = dataset_id
        super().__init__(
            f"The Play set {set_id} has no built instance version on the data set {dataset_id}."
        )


# -- the input values the use case fills --------------------------------------------------


@dataclass(frozen=True)
class ChoiceRead:
    """One option of a simulation's choices: its travellers and what each paid."""

    arc_id: str
    origin_hub: str
    destination_hub: str
    mode: Mode
    travellers: int
    price_paid_chf: float
    bike_legs: int


@dataclass(frozen=True)
class OfferRead:
    """A bike + PT option offered under the scheme: the solve's `PT+Bike` row under the model,
    every bike + PT option at the flat price under the flat price."""

    arc_id: str
    origin_hub: str
    destination_hub: str
    bike_price_chf: float


@dataclass(frozen=True)
class StationEndRead:
    station_id: str
    bikes: float
    empty: bool
    full: bool


@dataclass(frozen=True)
class MoreBikesRead:
    """The bikes `more-bikes v1` added and those that did not fit (the slot summary's)."""

    bikes_added: int | None
    bikes_not_fitted: int | None


@dataclass(frozen=True)
class StepRead:
    """One stored step of one day under one scheme."""

    time: str
    travellers: Mapping[str, int]
    choices: tuple[ChoiceRead, ...]
    offers: tuple[OfferRead, ...]
    bike_rides: int
    bike_revenue_chf: float
    stations_end: tuple[StationEndRead, ...]
    stations_start_empty: tuple[str, ...]
    stations_start_full: tuple[str, ...]
    pt_fare_chf: float
    car_parking_fee_chf: float
    # The key of the version's `flat` simulation at this step: it encodes the instance, the
    # rule, the flat price, the fare, the parking fee and the start stock.
    flat_key: str
    more_bikes: MoreBikesRead | None = None
    # The step's own start stock by station; None for the instance's seeded stock.
    start_stock: Mapping[str, float] | None = None


@dataclass(frozen=True)
class DayRead:
    """A stored day: its set day, its version's goals, and each `HHMM` step under the model and
    under the flat price (None: not priced, PI-5)."""

    day: PlayDay
    goals: Mapping[str, Number]
    model: Mapping[str, StepRead | None]
    flat: Mapping[str, StepRead | None]


@dataclass(frozen=True)
class CityRead:
    """The city of the set's instance version; `route_options` by `HHMM`, of each step's
    instance."""

    dataset_name: str
    centre_lat: float
    centre_lon: float
    radius_m: float
    hubs: tuple[HubRow, ...]
    stations: tuple[StationRow, ...]
    station_bikes: tuple[StationBikesRow, ...]
    hub_pairs: tuple[HubPairRow, ...]
    route_options: Mapping[str, tuple[RouteOptionRow, ...]]


@dataclass(frozen=True)
class ProvenanceRead:
    package_fingerprint: str
    solver_version: str
    instance_hash: str
    dataset_hashes: Mapping[str, str]
    # The traveller simulation's rule, `{id} v{version}`.
    simulation_rule: str


@dataclass(frozen=True)
class ExportInputs:
    play_set: PlaySet
    # In `days_of` order.
    days: tuple[DayRead, ...]
    city: CityRead
    provenance: ProvenanceRead
    set_file_hash: str
    exported_at: str


# -- flat days ------------------------------------------------------------------------------


@dataclass(frozen=True)
class FlatGroup:
    """A flat day: its id, the days compared with it (its head first) and each step, the first
    member's (in group order) that has it stored."""

    id: str
    members: tuple[str, ...]
    steps: Mapping[str, StepRead | None]


@dataclass(frozen=True)
class FlatGroups:
    groups: tuple[FlatGroup, ...]

    def group(self, flat_day_id: str) -> FlatGroup:
        return next(item for item in self.groups if item.id == flat_day_id)

    def flat_day_of(self, day_id: str) -> str:
        return next(item.id for item in self.groups if day_id in item.members)


def _first_difference(a: DayRead, b: DayRead) -> str | None:
    """The first step at which both days have a flat key and the keys differ."""
    for time, step in a.flat.items():
        other = b.flat.get(time)
        if step is not None and other is not None and step.flat_key != other.flat_key:
            return time
    return None


def group_flat_days(days: Sequence[DayRead], reference_day_id: str) -> FlatGroups:
    """The reference day heads `flat`; every other day, in set order, joins the first group
    whose head it never differs from, else heads `flat-{its id}`. `FlatKeysDiffer` when two
    members of one group differ at a step both hold."""
    ordered = sorted(days, key=lambda item: item.day.id != reference_day_id)
    groups: list[tuple[str, list[DayRead]]] = []
    for day in ordered:
        if not groups:
            groups.append((FLAT_DAY_ID, [day]))
            continue
        found = next(
            (members for _, members in groups if _first_difference(members[0], day) is None),
            None,
        )
        if found is None:
            groups.append((f"{FLAT_DAY_ID}-{day.day.id}", [day]))
        else:
            found.append(day)
    built: list[FlatGroup] = []
    for flat_id, members in groups:
        for index, first in enumerate(members):
            for second in members[index + 1 :]:
                step = _first_difference(first, second)
                if step is not None:
                    raise FlatKeysDiffer(first.day.id, second.day.id, step)
        times = list(members[0].flat)
        steps = {
            time: next((m.flat[time] for m in members if m.flat.get(time) is not None), None)
            for time in times
        }
        built.append(FlatGroup(flat_id, tuple(m.day.id for m in members), steps))
    return FlatGroups(tuple(built))


# -- figures --------------------------------------------------------------------------------


def _figure(
    value: float | int | None, rule: str | None, producer: Producer = "simulation"
) -> Figure:
    return Figure(value, producer, rule)


def _by_mode(values: Mapping[Mode, float | int | None], rule: str | None) -> ByMode:
    return ByMode(*(_figure(values[mode], rule) for mode in MODES))


def _carried_bike(step: StepRead) -> list[ChoiceRead]:
    return [item for item in step.choices if item.mode == "pt_bike" and item.travellers > 0]


def step_mean_bike_price(step: StepRead) -> float | None:
    """Σ travellers x offer price ÷ Σ travellers over the carried offers; None without one."""
    prices = {item.arc_id: item.bike_price_chf for item in step.offers}
    carried = [item for item in _carried_bike(step) if item.arc_id in prices]
    total = sum(item.travellers for item in carried)
    if not total:
        return None
    return sum(item.travellers * prices[item.arc_id] for item in carried) / total


def step_price_vs_flat(step: StepRead, flat_price_chf: float) -> float | None:
    """G-11 on the step's own carried bike + PT trips; None without one."""
    carried = _carried_bike(step)
    total = sum(item.travellers for item in carried)
    if not total:
        return None
    return (
        sum(
            item.travellers
            * (item.price_paid_chf - item.bike_legs * flat_price_chf - step.pt_fare_chf)
            for item in carried
        )
        / total
    )


def day_step(
    step: StepRead,
    level: int,
    flat: StepRead | None,
    is_flat_day: bool,
    flat_price_chf: float,
    cost_bike_chf: float,
    rule: str,
) -> DayStep:
    """The figures of one present step of `days.json`; `flat` is the step of the day's flat
    day (None when that step is missing: its comparison is a gap)."""
    travellers = {mode: step.travellers.get(mode, 0) for mode in MODES}
    everyone = sum(travellers.values())
    cost = step.bike_rides * cost_bike_chf
    if is_flat_day:
        change: Mapping[Mode, int | None] = dict.fromkeys(MODES, 0)
    elif flat is None:
        change = dict.fromkeys(MODES, None)
    else:
        change = {mode: travellers[mode] - flat.travellers.get(mode, 0) for mode in MODES}
    return DayStep(
        time=step.time,
        demand_level=level,
        travellers=_by_mode(travellers, rule),
        riders_of_100=_figure(travellers["pt_bike"] / everyone * 100 if everyone else None, rule),
        bike_rides=_figure(step.bike_rides, rule),
        mean_bike_price_chf=_figure(step_mean_bike_price(step), rule),
        price_vs_flat_same_trips_chf=_figure(step_price_vs_flat(step, flat_price_chf), rule),
        revenue_chf=_figure(step.bike_revenue_chf, rule),
        cost_chf=_figure(cost, rule),
        till_chf=_figure(step.bike_revenue_chf - cost, rule),
        net_change_vs_flat=_by_mode(change, rule),
        stations_empty_start=_figure(len(step.stations_start_empty), rule),
        stations_full_start=_figure(len(step.stations_start_full), rule),
        stations_empty_end=_figure(sum(1 for item in step.stations_end if item.empty), rule),
        stations_full_end=_figure(sum(1 for item in step.stations_end if item.full), rule),
    )


def largest_remainder(counts: Mapping[Mode, int]) -> dict[Mode, int] | None:
    """Each mode's share of all x 100, rounded to whole numbers that sum to 100: the floors,
    then one more for the largest remainders (ties in mode order). None when nobody travels."""
    total = sum(counts[mode] for mode in MODES)
    if not total:
        return None
    exact = {mode: counts[mode] * 100 / total for mode in MODES}
    shares = {mode: math.floor(exact[mode]) for mode in MODES}
    left = 100 - sum(shares.values())
    ranked = sorted(MODES, key=lambda mode: (-(exact[mode] - shares[mode]), MODES.index(mode)))
    for mode in ranked[:left]:
        shares[mode] += 1
    return shares


def _sum(items: Sequence[object], read: str) -> float | int | None:
    """The sum of the items' `read` figures; None over no item or with a gap."""
    values: list[float | int | None] = [getattr(item, read).value for item in items]
    if not values or any(item is None for item in values):
        return None
    return sum(item for item in values if item is not None)


def _weighted(steps: Sequence[DayStep], read: str) -> float | None:
    """The mean of the steps' `read` weighted by their bike rides; a gap weighs 0."""
    pairs: list[tuple[float, float]] = []
    for step in steps:
        found: Figure = getattr(step, read)
        if found.value is not None:
            pairs.append((float(found.value), float(step.bike_rides.value or 0)))
    weight = sum(rides for _, rides in pairs)
    if not weight:
        return None
    return sum(value * rides for value, rides in pairs) / weight


def day_totals(
    steps: Sequence[DayStep | None],
    flat_steps: Sequence[DayStep | None] | None,
    rule: str,
) -> DayTotals:
    """The day's totals; `flat_steps` is None for a flat day, whose comparisons are with
    itself."""
    own = [step for step in steps if step is not None]
    if flat_steps is None:
        common = own
    else:
        common = [
            step
            for step, flat in zip(steps, flat_steps, strict=True)
            if step is not None and flat is not None
        ]
    travellers = {mode: _sum([s.travellers for s in own], mode) for mode in MODES}
    counts = {mode: int(travellers[mode] or 0) for mode in MODES}
    shares = largest_remainder(counts) if own else None
    share_values: Mapping[Mode, int | None] = shares or dict.fromkeys(MODES, None)
    change = {mode: _sum([s.net_change_vs_flat for s in common], mode) for mode in MODES}
    return DayTotals(
        travellers=_by_mode(travellers, rule),
        till_chf=_figure(_sum(own, "till_chf"), rule),
        bike_rides=_figure(_sum(own, "bike_rides"), rule),
        riders_of_100=_figure(share_values["pt_bike"], LARGEST_REMAINDER_RULE),
        share_of_100=_by_mode(share_values, LARGEST_REMAINDER_RULE),
        mean_bike_price_chf=_figure(_weighted(own, "mean_bike_price_chf"), rule),
        price_vs_flat_same_trips_chf=_figure(
            _weighted(common, "price_vs_flat_same_trips_chf"), rule
        ),
        net_change_vs_flat=_by_mode(change, rule),
        steps_present=tuple(step.time for step in common),
    )


# -- the board ------------------------------------------------------------------------------


def board_of(play_set: PlaySet, stored_day_ids: Collection[str]) -> Board:
    """Only the decisions and options of a stored cell (PA-16); a stock-scale decision whose
    only option is today's stock is omitted."""
    cells = [
        (day.id, cell)
        for day, cell in zip(days_of(play_set), play_set.board.cells, strict=False)
        if day.id in stored_day_ids
    ]
    decisions: list[BoardDecision] = []
    for decision in play_set.board.decisions:
        used = {cell[decision.id] for _, cell in cells if decision.id in cell}
        options = tuple(
            BoardOption(item.id, item.value, decision.goal)
            for item in decision.options
            if item.id in used
        )
        only_today = (
            decision.stock_scale and len(options) == 1 and options[0].value == DEFAULT_STOCK_SCALE
        )
        if options and not only_today:
            decisions.append(BoardDecision(decision.id, decision.label_key, options))
    listed = {item.id for item in decisions}
    return Board(
        tuple(decisions),
        tuple(
            BoardCell(day_id, {key: value for key, value in cell.items() if key in listed})
            for day_id, cell in cells
        ),
    )


# -- the stops ------------------------------------------------------------------------------


@dataclass(frozen=True)
class StopTimes:
    traveller: str | None
    quiet: str | None
    evening: str | None


def _pick(times: Sequence[str], levels: Mapping[str, int], highest: bool) -> str | None:
    """The step of the highest (or lowest) level; ties go to the earliest."""
    if not times:
        return None
    sign = -1 if highest else 1
    return min(times, key=lambda time: (sign * levels[time], list(levels).index(time)))


def choose_stops(reference: Mapping[str, StepRead | None], levels: Mapping[str, int]) -> StopTimes:
    """On the reference day's present steps: `traveller` at the highest level, `quiet` at the
    lowest level after it, `evening` at the highest level from `EVENING_FROM` on."""
    present = [time for time in levels if reference.get(time) is not None]
    traveller = _pick(present, levels, highest=True)
    after = [time for time in present if traveller is not None and time > traveller]
    quiet = _pick(after, levels, highest=False) if traveller is not None else None
    evening = _pick([time for time in present if time >= EVENING_FROM], levels, highest=True)
    return StopTimes(traveller, quiet, evening)


def _hub_names(city: CityRead) -> dict[str, str]:
    return {hub.hub_id: hub_name(hub, city.stations) for hub in city.hubs}


def traveller_pair(
    step: str,
    days: Sequence[DayRead],
    flat: Mapping[str, StepRead | None],
    city: CityRead,
) -> StopPair:
    """Among the pairs whose step offers bike + PT, PT alone and the car, with a carried bike +
    PT trip in at least one stored day, the one with the most travellers on the flat day `flat`
    (`flat` is that day's steps); ties by hub name. `NoTravellerPair` when none qualifies."""
    modes: dict[tuple[str, str], set[str]] = {}
    for option in city.route_options.get(step, ()):
        modes.setdefault((option.origin_hub, option.destination_hub), set()).add(option.mode)
    carried = {
        (item.origin_hub, item.destination_hub)
        for day in days
        if (model := day.model.get(step)) is not None
        for item in _carried_bike(model)
    }
    candidates = [pair for pair, found in modes.items() if set(MODES) <= found and pair in carried]
    if not candidates:
        raise NoTravellerPair(step)
    flat_step = flat.get(step)
    on_flat: dict[tuple[str, str], int] = {}
    for item in flat_step.choices if flat_step is not None else ():
        pair = (item.origin_hub, item.destination_hub)
        on_flat[pair] = on_flat.get(pair, 0) + item.travellers
    names = _hub_names(city)

    def name(hub: str) -> str:
        return names.get(hub, hub)

    origin, destination = min(
        candidates, key=lambda pair: (-on_flat.get(pair, 0), name(pair[0]), name(pair[1]))
    )
    return StopPair(origin, destination, name(origin), name(destination))


def _carried_prices(step: StepRead) -> list[float]:
    carried = {item.arc_id for item in _carried_bike(step)}
    return [item.bike_price_chf for item in step.offers if item.arc_id in carried]


def _stops(
    times: StopTimes,
    pair: StopPair | None,
    day_steps: Mapping[str, Mapping[str, StepRead | None]],
    flat_ids: Collection[str],
    rule: str,
) -> tuple[Stop, ...]:
    stops: list[Stop] = []
    if times.traveller is not None and pair is not None:
        at = times.traveller
        inputs: dict[str, TravellerInputs] = {}
        quiet: dict[str, QuietInputs] = {}
        for day_id, steps in day_steps.items():
            producer: Producer = "lab_input" if day_id in flat_ids else "model"
            step = steps.get(at)
            prices = _carried_prices(step) if step is not None else []
            low, high = (min(prices), max(prices)) if prices else (None, None)
            inputs[day_id] = TravellerInputs(
                Figure(low, producer, None), Figure(high, producer, None)
            )
            short = None if step is None else sum(1 for s in step.stations_end if s.empty)
            quiet[day_id] = QuietInputs(_figure(short, rule))
        stops.append(TravellerStop(at, "traveller", pair, inputs))
        if times.quiet is not None:
            stops.append(QuietStop(times.quiet, "quiet", pair, quiet))
    if times.evening is not None:
        at = times.evening
        stations: dict[str, tuple[StationState, ...]] = {}
        evening: dict[str, EveningInputs] = {}
        for day_id, steps in day_steps.items():
            step = steps.get(at)
            if step is None:
                stations[day_id] = ()
                evening[day_id] = EveningInputs(_figure(None, rule))
                continue
            states = [StationState(item, "empty") for item in step.stations_start_empty]
            states += [StationState(item, "full") for item in step.stations_start_full]
            stations[day_id] = tuple(sorted(states, key=lambda item: (item.id, item.state)))
            evening[day_id] = EveningInputs(_figure(len(step.stations_start_empty), rule))
        stops.append(EveningStop(at, "evening", stations, evening))
    return tuple(stops)


# -- the city -------------------------------------------------------------------------------


def car_cost_per_km(options: Iterable[RouteOptionRow]) -> float | None:
    """The least-squares slope of the stored car options' cost against their distance in km;
    None with fewer than two distinct distances. Read from the model's output, never from its
    constants."""
    points = [
        (item.total_distance_m / 1000, item.car_cost_chf)
        for item in options
        if item.mode == "car" and item.car_cost_chf is not None
    ]
    if len({x for x, _ in points}) < 2:
        return None
    mean_x = sum(x for x, _ in points) / len(points)
    mean_y = sum(y for _, y in points) / len(points)
    spread = sum((x - mean_x) ** 2 for x, _ in points)
    return sum((x - mean_x) * (y - mean_y) for x, y in points) / spread


def city_facts(
    play_set: PlaySet,
    days: Sequence[DayRead],
    groups: FlatGroups,
    city: CityRead,
) -> CityFacts:
    by_id = {day.day.id: day for day in days}
    reference = by_id[play_set.reference_day_id]
    parking = {day_id: day.goals["car_parking_fee_chf"] for day_id, day in by_id.items()}
    for group in groups.groups:
        parking[group.id] = by_id[group.members[0]].goals["car_parking_fee_chf"]
    all_options = [item for options in city.route_options.values() for item in options]
    name = city_name(city.dataset_name)
    centre = nearest_stop_name((city.centre_lat, city.centre_lon), city.stations)
    return CityFacts(
        city_name=name,
        centre_name=centre if centre is not None else name,
        radius_km=Figure(city.radius_m / 1000, "lab_input"),
        hubs=Figure(len(city.hubs), "lab_input"),
        stations=Figure(len(city.station_bikes), "lab_input"),
        docks=Figure(sum(item.capacity for item in city.station_bikes), "lab_input"),
        bikes_at_start=Figure(
            sum(item.inventory_start for item in city.station_bikes), "lab_input"
        ),
        pt_fare_chf=Figure(reference.goals["pt_fare_chf"], "lab_input"),
        car_cost_per_km_chf=Figure(
            car_cost_per_km(all_options), "demonstrator", CAR_COST_PER_KM_RULE
        ),
        ride_cost_chf=Figure(reference.goals["cost_bike_chf"], "lab_input"),
        parking_fee_chf={day_id: Figure(fee, "lab_input") for day_id, fee in parking.items()},
        sources=SOURCES,
    )


def city_document(city: CityRead) -> City:
    names = _hub_names(city)
    located = {item.station_id: item for item in city.stations}
    return City(
        hubs=tuple(Hub(hub.hub_id, names[hub.hub_id], hub.lat, hub.lon) for hub in city.hubs),
        stations=tuple(
            Station(
                item.station_id,
                located[item.station_id].lat,
                located[item.station_id].lon,
                Figure(item.capacity, "real_city"),
                Figure(item.inventory_start, "real_city"),
            )
            for item in sorted(city.station_bikes, key=lambda row: row.station_id)
            if item.station_id in located
        ),
        lines=tuple(
            Line(item.origin_hub, item.destination_hub)
            for item in sorted(
                city.hub_pairs, key=lambda row: (row.origin_hub, row.destination_hub)
            )
        ),
    )


def provenance_of(
    play_set: PlaySet, days: Sequence[DayRead], read: ProvenanceRead, set_file_hash: str
) -> Provenance:
    """No database id, run id or clock value: two exports of the same stored days agree."""
    rules = [read.simulation_rule]
    if play_set.stock_rule == CHAINED:
        rules.append(CHAINED_STOCK_RULE)
    if any(float(day.day.stock_scale) != DEFAULT_STOCK_SCALE for day in days):
        rules.append(MORE_BIKES_RULE)
    return Provenance(
        package_fingerprint=read.package_fingerprint,
        solver_version=read.solver_version,
        set_file_hash=set_file_hash,
        instance_hash=read.instance_hash,
        dataset_hashes=dict(read.dataset_hashes),
        rule_ids=tuple(rules),
    )


# -- the day files --------------------------------------------------------------------------


def _day_file_step(
    step: StepRead, options: Sequence[RouteOptionRow], is_flat_day: bool, rule: str
) -> DayFileStep:
    legs = {item.arc_id: item.legs for item in options}
    carried: dict[str, int] = {}
    pairs: dict[tuple[str, str], dict[Mode, int]] = {}
    for item in step.choices:
        pair = pairs.setdefault((item.origin_hub, item.destination_hub), dict.fromkeys(MODES, 0))
        pair[item.mode] += item.travellers
        carried[item.arc_id] = carried.get(item.arc_id, 0) + item.travellers
    offers: dict[tuple[str, str], list[DayOffer]] = {}
    producer: Producer = "lab_input" if is_flat_day else "model"
    for offer in sorted(step.offers, key=lambda item: item.arc_id):
        key = (offer.origin_hub, offer.destination_hub)
        pairs.setdefault(key, dict.fromkeys(MODES, 0))
        taken = carried.get(offer.arc_id, 0)
        named = []
        for leg in legs.get(offer.arc_id, ()):
            quoted = quoted_leg(leg)
            named.append(Leg(quoted.mode, quoted.from_name or "", quoted.to_name or ""))
        offers.setdefault(key, []).append(
            DayOffer(
                offer.arc_id,
                Figure(offer.bike_price_chf, producer, None),
                tuple(named),
                _figure(taken, rule),
                "carried" if taken > 0 else "offered_nobody",
            )
        )
    return DayFileStep(
        time=step.time,
        pairs=tuple(
            DayPair(
                origin,
                destination,
                _by_mode(found, rule),
                tuple(offers.get((origin, destination), ())),
            )
            for (origin, destination), found in sorted(pairs.items())
        ),
        stations_end=tuple(
            StationBikes(item.station_id, _figure(item.bikes, rule))
            for item in sorted(step.stations_end, key=lambda row: row.station_id)
        ),
    )


# -- the bundle -----------------------------------------------------------------------------


def _plain(value: object) -> object:
    """The JSON value of a document, for hashing: dataclasses by field, maps by key."""
    if is_dataclass(value) and not isinstance(value, type):
        return {item.name: _plain(getattr(value, item.name)) for item in fields(value)}
    if isinstance(value, Mapping):
        return {str(key): _plain(item) for key, item in value.items()}
    if isinstance(value, tuple | list):
        return [_plain(item) for item in value]
    return value


def _digest(value: object) -> str:
    canonical = json.dumps(_plain(value), sort_keys=True, separators=(",", ":"), ensure_ascii=True)
    return hashlib.sha256(canonical.encode("ascii")).hexdigest()[:BUNDLE_HASH_LENGTH]


def bundle_id_of(bundle: PlayBundle) -> str:
    """`{set}-{first 12 hex of the sha256 of the content without bundle_id and exported_at}`."""
    blank = replace(bundle, manifest=replace(bundle.manifest, bundle_id="", exported_at=""))
    return f"{bundle.manifest.set}-{_digest(blank)}"


def _start_stock(
    step: StepRead | None, seeded: Sequence[StationBikesRow], rule: str | None
) -> tuple[StationBikes, ...] | None:
    if step is None or step.start_stock is None:
        return None
    own = {item.station_id: item.inventory_start for item in seeded}
    if all(step.start_stock.get(station, bikes) == bikes for station, bikes in own.items()):
        return None
    return tuple(
        StationBikes(station, _figure(bikes, rule))
        for station, bikes in sorted(step.start_stock.items())
    )


def _more_bikes(day: DayRead, grid: Sequence[str]) -> MoreBikes | None:
    if float(day.day.stock_scale) == DEFAULT_STOCK_SCALE:
        return None
    found = next(
        (
            step.more_bikes
            for t in grid
            if (step := day.model.get(t)) is not None and step.more_bikes
        ),
        None,
    )
    added = None if found is None else found.bikes_added
    not_fit = None if found is None else found.bikes_not_fitted
    return MoreBikes(_figure(added, MORE_BIKES_RULE), _figure(not_fit, MORE_BIKES_RULE))


def build_bundle(inputs: ExportInputs) -> PlayBundle:
    """Every document of the bundle; `pairs`, `geometry` and `who_pays` are empty here (story
    p2-3 fills them). Checked with `check_bundle`."""
    play_set = inputs.play_set
    levels = play_set.day.levels
    grid = list(levels)
    rule = inputs.provenance.simulation_rule
    days = inputs.days
    reference_id = play_set.reference_day_id
    by_id = {day.day.id: day for day in days}
    reference = by_id[reference_id]
    flat_price = float(reference.goals["flat_price_per_ride_chf"])
    groups = group_flat_days(days, reference_id)
    flat_ids = [group.id for group in groups.groups]

    day_steps: dict[str, Mapping[str, StepRead | None]] = {day.day.id: day.model for day in days}
    for group in groups.groups:
        day_steps[group.id] = group.steps

    def steps_of(
        day_id: str, is_flat_day: bool, flat_id: str | None, cost: float
    ) -> list[DayStep | None]:
        own = day_steps[day_id]
        flat = day_steps[flat_id] if flat_id is not None else {}
        found: list[DayStep | None] = []
        for time in grid:
            step = own.get(time)
            found.append(
                None
                if step is None
                else day_step(
                    step, levels[time], flat.get(time), is_flat_day, flat_price, cost, rule
                )
            )
        return found

    computed: dict[str, Day] = {}
    flat_computed: dict[str, list[DayStep | None]] = {}
    for group in groups.groups:
        head = by_id[group.members[0]]
        steps = steps_of(group.id, True, None, float(head.goals["cost_bike_chf"]))
        flat_computed[group.id] = steps
    for day in days:
        flat_id = groups.flat_day_of(day.day.id)
        steps = steps_of(day.day.id, False, flat_id, float(day.goals["cost_bike_chf"]))
        first = day.model.get(grid[0])
        computed[day.day.id] = Day(
            kind="cell" if day.day.kind == "cell" else "extra",
            steps=tuple(steps),
            totals=day_totals(steps, flat_computed[flat_id], rule),
            flat_day_id=flat_id,
            start_stock=_start_stock(first, inputs.city.station_bikes, rule),
            more_bikes=_more_bikes(day, grid),
        )
    for group in groups.groups:
        steps = flat_computed[group.id]
        computed[group.id] = Day(
            kind="flat", steps=tuple(steps), totals=day_totals(steps, None, rule)
        )

    day_files = {
        day_id: DayFile(
            tuple(
                None
                if (step := day_steps[day_id].get(time)) is None
                else _day_file_step(
                    step, inputs.city.route_options.get(time, ()), day_id in flat_ids, rule
                )
                for time in grid
            )
        )
        for day_id in computed
    }

    times = choose_stops(reference.model, levels)
    pair = (
        traveller_pair(times.traveller, days, groups.group(FLAT_DAY_ID).steps, inputs.city)
        if times.traveller is not None
        else None
    )
    ordered_steps = {day_id: day_steps[day_id] for day_id in computed}
    manifest = Manifest(
        bundle_id="",
        set=play_set.id,
        scenario=play_set.scenario,
        data=play_set.data,
        exported_at=inputs.exported_at,
        step_minutes=play_set.day.every,
        steps=tuple(grid),
        day_length_steps=len(grid),
        flat_price_chf=Figure(flat_price, "lab_input"),
        board=board_of(play_set, set(by_id)),
        reference_day_id=reference_id,
        extra_days=tuple(
            ExtraDay(item.id, item.kind, item.label_key) for item in play_set.extra_days
        ),
        stops=_stops(times, pair, ordered_steps, flat_ids, rule),
        city=city_facts(play_set, days, groups, inputs.city),
        provenance=provenance_of(play_set, days, inputs.provenance, inputs.set_file_hash),
    )
    empty_block = PairBlock(
        pair.origin_hub if pair is not None else "",
        pair.destination_hub if pair is not None else "",
        {day_id: {} for day_id in computed},
        {},
    )
    bundle = PlayBundle(
        manifest=manifest,
        city=city_document(inputs.city),
        days=Days(computed),
        day_files=day_files,
        pairs=Pairs(empty_block, empty_block),
        geometry=Geometry({}),
        who_pays=WhoPays({}),
    )
    bundle = replace(bundle, manifest=replace(manifest, bundle_id=bundle_id_of(bundle)))
    check_bundle(bundle)
    return bundle


# -- index.json -----------------------------------------------------------------------------


def board_hash(board: Board) -> str:
    """The first 12 hex of the sha256 of the canonical JSON of `manifest.board`."""
    return _digest(board)


def index_entry(manifest: Manifest) -> IndexEntry:
    return IndexEntry(
        manifest.bundle_id,
        manifest.set,
        manifest.scenario,
        manifest.data,
        manifest.exported_at,
        board_hash(manifest.board),
        None,
    )


def _newest(entries: Iterable[IndexEntry]) -> IndexEntry | None:
    return max(entries, key=lambda item: (item.exported_at, item.id), default=None)


def updated_index(index: BundleIndex | None, entry: IndexEntry) -> BundleIndex:
    """The index with `entry` (replacing one of the same id), every scenario-2 `pairs_with`
    recomputed (the newest scenario-1 bundle with the same board hash and data), and `default`
    the newest computed scenario-1 bundle, else the newest sample one."""
    kept = [item for item in (index.bundles if index is not None else ()) if item.id != entry.id]
    entries = sorted([*kept, entry], key=lambda item: (item.exported_at, item.id))
    ones = [item for item in entries if item.scenario == 1]

    def paired(item: IndexEntry) -> IndexEntry:
        if item.scenario == 1:
            return replace(item, pairs_with=None)
        match = _newest(
            one for one in ones if (one.board_hash, one.data) == (item.board_hash, item.data)
        )
        return replace(item, pairs_with=None if match is None else match.id)

    entries = [paired(item) for item in entries]
    default = (
        _newest(item for item in ones if item.data == "computed")
        or _newest(item for item in ones if item.data == "sample")
        or _newest(item for item in entries if item.data == "sample")
        or _newest(entries)
    )
    assert default is not None  # `entries` holds `entry`
    result = BundleIndex(default.id, tuple(entries))
    check_index(result)
    return result
