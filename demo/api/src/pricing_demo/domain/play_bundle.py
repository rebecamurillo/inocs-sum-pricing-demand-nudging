"""The Play bundle: every file the export writes for Play's screens, as one definition (CAP-1,
PA-3, PA-13, PA-14, PA-15, ARCHITECTURE.md § 5.1).

A bundle is seven files: `manifest.json`, `city.json`, `days.json`, one `day-{id}.json` per day,
`pairs.json`, `geometry.json` and `who-pays.json`; `index.json` lists the bundles beside them.
Every number a screen states is a `Figure`, `{value, producer, rule?}`, whose `value` is `None`
for a gap. Ids, `HHMM` times, names, statuses, coordinates and polylines are not figures.

The domain imports no third-party package, so these are standard-library frozen dataclasses.
`infrastructure/play_bundle/` validates JSON against them and writes their JSON Schema with
Pydantic, which reads stdlib dataclasses natively: the export, the schema and the web's types
come from this one module. `__pydantic_config__` is a plain mapping Pydantic reads; it refuses
unknown keys (so a stations figure under `totals` is refused) and makes the schema say
`additionalProperties: false`.

`check_bundle` holds the rules between the files, which no single file's shape can say.
"""

import re
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from typing import ClassVar, Literal, NoReturn

from pricing_demo.domain.errors import DomainError

Producer = Literal["model", "simulation", "demonstrator", "lab_input", "real_city"]
Mode = Literal["pt_bike", "pt_only", "car"]

# Read by Pydantic in infrastructure: unknown keys are refused, JSON types are not coerced, and
# NaN and infinity are refused (they are not JSON; a missing number is a gap, `None`).
_CONFIG: Mapping[str, object] = {"extra": "forbid", "strict": True, "allow_inf_nan": False}

_HHMM = re.compile(r"[0-9]{4}")
_ROUTE_KEY = re.compile(r"[0-9]{4}/.+")


class PlayBundleRefused(DomainError):
    def __init__(self, document: str, field: str, value: object, reason: str) -> None:
        self.document = document
        self.field = field
        self.value = value
        self.reason = reason
        super().__init__(f"Play bundle {document}: {field} = {value!r} is refused: {reason}.")


@dataclass(frozen=True)
class Figure:
    """A number a screen states, with what produced it; `value` `None` is a gap (PI-5)."""

    __pydantic_config__: ClassVar[Mapping[str, object]] = _CONFIG
    value: float | int | None
    producer: Producer
    rule: str | None = None


@dataclass(frozen=True)
class ByMode:
    __pydantic_config__: ClassVar[Mapping[str, object]] = _CONFIG
    pt_bike: Figure
    pt_only: Figure
    car: Figure


# manifest.json


@dataclass(frozen=True)
class BoardOption:
    __pydantic_config__: ClassVar[Mapping[str, object]] = _CONFIG
    id: str
    value: float | int
    goal: str | None


@dataclass(frozen=True)
class BoardDecision:
    __pydantic_config__: ClassVar[Mapping[str, object]] = _CONFIG
    id: str
    label_key: str
    options: tuple[BoardOption, ...]


@dataclass(frozen=True)
class BoardCell:
    __pydantic_config__: ClassVar[Mapping[str, object]] = _CONFIG
    day_id: str
    # Decision id -> option id, as `domain/play_sets.py` `Board.cells`.
    options: Mapping[str, str]


@dataclass(frozen=True)
class Board:
    __pydantic_config__: ClassVar[Mapping[str, object]] = _CONFIG
    decisions: tuple[BoardDecision, ...]
    cells: tuple[BoardCell, ...]


@dataclass(frozen=True)
class ExtraDay:
    __pydantic_config__: ClassVar[Mapping[str, object]] = _CONFIG
    id: str
    kind: Literal["model_default", "city_card"]
    label_key: str


@dataclass(frozen=True)
class StopPair:
    __pydantic_config__: ClassVar[Mapping[str, object]] = _CONFIG
    origin_hub: str
    destination_hub: str
    origin_name: str
    destination_name: str


@dataclass(frozen=True)
class TravellerInputs:
    __pydantic_config__: ClassVar[Mapping[str, object]] = _CONFIG
    bike_price_min_chf: Figure
    bike_price_max_chf: Figure


@dataclass(frozen=True)
class TravellerStop:
    __pydantic_config__: ClassVar[Mapping[str, object]] = _CONFIG
    time: str
    kind: Literal["traveller"]
    pair: StopPair
    # Day id -> inputs: exactly the day ids of days.json.
    inputs: Mapping[str, TravellerInputs]


@dataclass(frozen=True)
class QuietInputs:
    __pydantic_config__: ClassVar[Mapping[str, object]] = _CONFIG
    stations_short_at_traveller: Figure


@dataclass(frozen=True)
class QuietStop:
    __pydantic_config__: ClassVar[Mapping[str, object]] = _CONFIG
    time: str
    kind: Literal["quiet"]
    pair: StopPair
    inputs: Mapping[str, QuietInputs]


@dataclass(frozen=True)
class StationState:
    __pydantic_config__: ClassVar[Mapping[str, object]] = _CONFIG
    id: str
    state: Literal["empty", "full"]


@dataclass(frozen=True)
class EveningInputs:
    __pydantic_config__: ClassVar[Mapping[str, object]] = _CONFIG
    stations_short_start: Figure


@dataclass(frozen=True)
class EveningStop:
    __pydantic_config__: ClassVar[Mapping[str, object]] = _CONFIG
    time: str
    kind: Literal["evening"]
    stations: Mapping[str, tuple[StationState, ...]]
    inputs: Mapping[str, EveningInputs]


Stop = TravellerStop | QuietStop | EveningStop


@dataclass(frozen=True)
class Source:
    __pydantic_config__: ClassVar[Mapping[str, object]] = _CONFIG
    label: str
    url: str | None


@dataclass(frozen=True)
class CityFacts:
    __pydantic_config__: ClassVar[Mapping[str, object]] = _CONFIG
    city_name: str
    centre_name: str
    radius_km: Figure
    hubs: Figure
    stations: Figure
    docks: Figure
    bikes_at_start: Figure
    pt_fare_chf: Figure
    car_cost_per_km_chf: Figure
    ride_cost_chf: Figure
    # Day id -> the car parking fee of that day.
    parking_fee_chf: Mapping[str, Figure]
    sources: tuple[Source, ...]
    # The integrated bike + public transport fare of a scenario-2 set; null on scenario 1,
    # where bike + PT trips pay `pt_fare_chf`.
    pt_fare_intermodal_chf: Figure | None = None


@dataclass(frozen=True)
class Provenance:
    __pydantic_config__: ClassVar[Mapping[str, object]] = _CONFIG
    package_fingerprint: str
    solver_version: str
    set_file_hash: str
    instance_hash: str
    dataset_hashes: Mapping[str, str]
    rule_ids: tuple[str, ...]


@dataclass(frozen=True)
class Manifest:
    __pydantic_config__: ClassVar[Mapping[str, object]] = _CONFIG
    bundle_id: str
    set: str
    scenario: Literal[1, 2]
    data: Literal["sample", "computed"]
    exported_at: str
    step_minutes: int
    steps: tuple[str, ...]
    day_length_steps: int
    flat_price_chf: Figure
    board: Board
    reference_day_id: str
    extra_days: tuple[ExtraDay, ...]
    stops: tuple[Stop, ...]
    city: CityFacts
    provenance: Provenance


# city.json


@dataclass(frozen=True)
class Hub:
    __pydantic_config__: ClassVar[Mapping[str, object]] = _CONFIG
    id: str
    name: str
    lat: float
    lon: float


@dataclass(frozen=True)
class Station:
    __pydantic_config__: ClassVar[Mapping[str, object]] = _CONFIG
    id: str
    lat: float
    lon: float
    capacity: Figure
    seeded_stock: Figure


@dataclass(frozen=True)
class Line:
    __pydantic_config__: ClassVar[Mapping[str, object]] = _CONFIG
    origin_hub: str
    destination_hub: str


@dataclass(frozen=True)
class City:
    __pydantic_config__: ClassVar[Mapping[str, object]] = _CONFIG
    hubs: tuple[Hub, ...]
    stations: tuple[Station, ...]
    lines: tuple[Line, ...]


# days.json


@dataclass(frozen=True)
class StationBikes:
    __pydantic_config__: ClassVar[Mapping[str, object]] = _CONFIG
    id: str
    bikes: Figure


@dataclass(frozen=True)
class MoreBikes:
    __pydantic_config__: ClassVar[Mapping[str, object]] = _CONFIG
    added: Figure
    not_fit: Figure


@dataclass(frozen=True)
class DayStep:
    __pydantic_config__: ClassVar[Mapping[str, object]] = _CONFIG
    time: str
    demand_level: int
    travellers: ByMode
    riders_of_100: Figure
    bike_rides: Figure
    mean_bike_price_chf: Figure
    price_vs_flat_same_trips_chf: Figure
    revenue_chf: Figure
    cost_chf: Figure
    till_chf: Figure
    net_change_vs_flat: ByMode
    stations_empty_start: Figure
    stations_full_start: Figure
    stations_empty_end: Figure
    stations_full_end: Figure


@dataclass(frozen=True)
class DayTotals:
    """The day's values a screen states; never a stations figure."""

    __pydantic_config__: ClassVar[Mapping[str, object]] = _CONFIG
    travellers: ByMode
    till_chf: Figure
    bike_rides: Figure
    riders_of_100: Figure
    share_of_100: ByMode
    mean_bike_price_chf: Figure
    price_vs_flat_same_trips_chf: Figure
    net_change_vs_flat: ByMode
    # The steps present in both the day and its flat day; a flat day's own present steps.
    steps_present: tuple[str, ...]


@dataclass(frozen=True)
class Day:
    __pydantic_config__: ClassVar[Mapping[str, object]] = _CONFIG
    kind: Literal["flat", "cell", "extra"]
    # A missing step is null.
    steps: tuple[DayStep | None, ...]
    totals: DayTotals
    # The flat day this day is compared against; absent on a flat day.
    flat_day_id: str | None = None
    # Only when it differs from the seeded stock.
    start_stock: tuple[StationBikes, ...] | None = None
    more_bikes: MoreBikes | None = None


@dataclass(frozen=True)
class Days:
    __pydantic_config__: ClassVar[Mapping[str, object]] = _CONFIG
    days: Mapping[str, Day]


# The file of each day: day-{id}.json


@dataclass(frozen=True)
class Leg:
    __pydantic_config__: ClassVar[Mapping[str, object]] = _CONFIG
    mode: str
    from_name: str
    to_name: str


@dataclass(frozen=True)
class DayOffer:
    __pydantic_config__: ClassVar[Mapping[str, object]] = _CONFIG
    arc_id: str
    bike_price_chf: Figure
    legs: tuple[Leg, ...]
    carried: Figure
    status: Literal["carried", "offered_nobody"]


@dataclass(frozen=True)
class DayPair:
    __pydantic_config__: ClassVar[Mapping[str, object]] = _CONFIG
    origin_hub: str
    destination_hub: str
    travellers: ByMode
    offers: tuple[DayOffer, ...]


@dataclass(frozen=True)
class DayFileStep:
    __pydantic_config__: ClassVar[Mapping[str, object]] = _CONFIG
    time: str
    pairs: tuple[DayPair, ...]
    stations_end: tuple[StationBikes, ...]


@dataclass(frozen=True)
class DayFile:
    __pydantic_config__: ClassVar[Mapping[str, object]] = _CONFIG
    steps: tuple[DayFileStep | None, ...]


# pairs.json


@dataclass(frozen=True)
class PairOffer:
    __pydantic_config__: ClassVar[Mapping[str, object]] = _CONFIG
    arc_id: str
    trip_key: str
    legs: tuple[Leg, ...]
    minutes: Figure
    bike_price_chf: Figure
    tipping_price_chf: Figure
    best_other: Literal["pt_only", "car"] | None
    minutes_saved_vs_best_other: Figure
    status: Literal["carried", "offered_nobody", "not_offered"]


@dataclass(frozen=True)
class SplitOption:
    __pydantic_config__: ClassVar[Mapping[str, object]] = _CONFIG
    arc_id: str
    mode: Mode
    travellers: Figure
    travellers_flat: Figure


@dataclass(frozen=True)
class PairDayStep:
    __pydantic_config__: ClassVar[Mapping[str, object]] = _CONFIG
    offers: tuple[PairOffer, ...]
    split: tuple[SplitOption, ...]


@dataclass(frozen=True)
class OtherOption:
    __pydantic_config__: ClassVar[Mapping[str, object]] = _CONFIG
    arc_id: str
    minutes: Figure
    cost_chf: Figure


@dataclass(frozen=True)
class PairModes:
    __pydantic_config__: ClassVar[Mapping[str, object]] = _CONFIG
    pt_only: tuple[OtherOption, ...]
    car: tuple[OtherOption, ...]


@dataclass(frozen=True)
class PairBlock:
    __pydantic_config__: ClassVar[Mapping[str, object]] = _CONFIG
    origin_hub: str
    destination_hub: str
    # Day id -> HHMM -> the step.
    days: Mapping[str, Mapping[str, PairDayStep]]
    # HHMM -> the other options of the pair at that step.
    steps: Mapping[str, PairModes]


@dataclass(frozen=True)
class Pairs:
    __pydantic_config__: ClassVar[Mapping[str, object]] = _CONFIG
    traveller: PairBlock
    worked_example: PairBlock


# geometry.json


@dataclass(frozen=True)
class Route:
    __pydantic_config__: ClassVar[Mapping[str, object]] = _CONFIG
    mode: Mode
    polyline: tuple[tuple[float, float], ...]


@dataclass(frozen=True)
class Geometry:
    __pydantic_config__: ClassVar[Mapping[str, object]] = _CONFIG
    # Keyed `{HHMM}/{arc_id}`.
    routes: Mapping[str, Route]


# who-pays.json


@dataclass(frozen=True)
class HubPays:
    __pydantic_config__: ClassVar[Mapping[str, object]] = _CONFIG
    name: str
    mean_diff_vs_flat_chf: Figure
    pay_more: Figure
    pay_less: Figure


@dataclass(frozen=True)
class NotSeparable:
    __pydantic_config__: ClassVar[Mapping[str, object]] = _CONFIG
    not_separable: Literal[True]


@dataclass(frozen=True)
class WhoPays:
    __pydantic_config__: ClassVar[Mapping[str, object]] = _CONFIG
    # Day id -> origin hub id -> what its travellers pay against the day's flat day.
    days: Mapping[str, Mapping[str, HubPays] | NotSeparable]


# index.json


@dataclass(frozen=True)
class IndexEntry:
    __pydantic_config__: ClassVar[Mapping[str, object]] = _CONFIG
    id: str
    set: str
    scenario: Literal[1, 2]
    data: Literal["sample", "computed"]
    exported_at: str
    board_hash: str
    pairs_with: str | None


@dataclass(frozen=True)
class BundleIndex:
    __pydantic_config__: ClassVar[Mapping[str, object]] = _CONFIG
    default: str
    bundles: tuple[IndexEntry, ...]


# The root type of each document, by file name; `day.json` is the shape of every day-{id}.json.
DOCUMENTS: Mapping[str, type] = {
    "manifest.json": Manifest,
    "city.json": City,
    "days.json": Days,
    "day.json": DayFile,
    "pairs.json": Pairs,
    "geometry.json": Geometry,
    "who-pays.json": WhoPays,
    "index.json": BundleIndex,
}


@dataclass(frozen=True)
class PlayBundle:
    manifest: Manifest
    city: City
    days: Days
    # Day id -> that day's day-{id}.json.
    day_files: Mapping[str, DayFile]
    pairs: Pairs
    geometry: Geometry
    who_pays: WhoPays


def _refuse(document: str, field: str, value: object, reason: str) -> NoReturn:
    raise PlayBundleRefused(document, field, value, reason)


def _hhmm(document: str, field: str, value: str) -> None:
    if not _HHMM.fullmatch(value):
        _refuse(document, field, value, "it is not a 4-digit HHMM time")


def _same_ids(document: str, field: str, ids: Iterable[str], day_ids: list[str]) -> None:
    given = list(ids)
    for day_id in day_ids:
        if day_id not in given:
            _refuse(document, field, day_id, "the day of days.json is missing")
    for day_id in given:
        if day_id not in day_ids:
            _refuse(document, field, day_id, "it is not a day of days.json")


def _step_list(
    document: str, field: str, steps: tuple[DayStep | DayFileStep | None, ...], grid: list[str]
) -> None:
    if len(steps) != len(grid):
        _refuse(document, field, len(steps), f"the day has {len(grid)} steps")
    for index, step in enumerate(steps):
        if step is not None and step.time != grid[index]:
            _refuse(document, f"{field}[{index}].time", step.time, f"step {index} is {grid[index]}")


def _check_days(days: Days, grid: list[str]) -> None:
    for day_id, day in days.days.items():
        at = f"days.{day_id}"
        _step_list("days.json", f"{at}.steps", day.steps, grid)
        for time in day.totals.steps_present:
            if time not in grid:
                _refuse("days.json", f"{at}.totals.steps_present", time, "it is not a step")
        if day.kind == "flat":
            if day.flat_day_id is not None:
                _refuse("days.json", f"{at}.flat_day_id", day.flat_day_id, "a flat day has none")
            continue
        flat = days.days.get(day.flat_day_id) if day.flat_day_id is not None else None
        if flat is None or flat.kind != "flat":
            _refuse("days.json", f"{at}.flat_day_id", day.flat_day_id, "it names no flat day")


def _check_stops(manifest: Manifest, grid: list[str], day_ids: list[str]) -> None:
    for index, stop in enumerate(manifest.stops):
        at = f"stops[{index}]"
        _hhmm("manifest.json", f"{at}.time", stop.time)
        if stop.time not in grid:
            _refuse("manifest.json", f"{at}.time", stop.time, "it is not a step")
        _same_ids("manifest.json", f"{at}.inputs", stop.inputs, day_ids)
        if isinstance(stop, EveningStop):
            _same_ids("manifest.json", f"{at}.stations", stop.stations, day_ids)


def _check_pairs(pairs: Pairs, day_ids: list[str]) -> None:
    for name, block in (("traveller", pairs.traveller), ("worked_example", pairs.worked_example)):
        _same_ids("pairs.json", f"{name}.days", block.days, day_ids)
        for day_id, steps in block.days.items():
            for time in steps:
                _hhmm("pairs.json", f"{name}.days.{day_id}", time)
        for time in block.steps:
            _hhmm("pairs.json", f"{name}.steps", time)


def check_bundle(bundle: PlayBundle) -> None:
    """Refuses, with `PlayBundleRefused`, a bundle whose files disagree with each other."""
    manifest = bundle.manifest
    grid = list(manifest.steps)
    for index, time in enumerate(grid):
        _hhmm("manifest.json", f"steps[{index}]", time)
    if manifest.day_length_steps != len(grid):
        _refuse(
            "manifest.json",
            "day_length_steps",
            manifest.day_length_steps,
            f"steps has {len(grid)} entries",
        )
    day_ids = list(bundle.days.days)
    _check_days(bundle.days, grid)
    _same_ids("day-{id}.json", "(files)", bundle.day_files, day_ids)
    for day_id, day_file in bundle.day_files.items():
        _step_list(f"day-{day_id}.json", "steps", day_file.steps, grid)
    _check_stops(manifest, grid, day_ids)
    _check_pairs(bundle.pairs, day_ids)
    for key in bundle.geometry.routes:
        if not _ROUTE_KEY.fullmatch(key):
            _refuse("geometry.json", "routes", key, "the key is not {HHMM}/{arc_id}")


def check_index(index: BundleIndex) -> None:
    """Refuses an `index.json` whose `default` names no bundle of it."""
    if not any(entry.id == index.default for entry in index.bundles):
        _refuse("index.json", "default", index.default, "it names no bundle of the index")
