"""City data sets: an immutable import of a city's timetable and bike stations."""

from collections.abc import Collection, Iterable, Mapping
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from typing import Literal

from pricing_demo.domain.errors import DomainError
from pricing_demo.domain.system_status import ComponentName, ComponentStatus, no_city_data_status

GENEVA_SLUG = "geneva"
GENEVA_NAME = "Geneva · tpg + Donkey Republic"
NO_BUS_SHAPE_REASON = "no bus shape was produced"


def city_name(dataset_name: str) -> str:
    """The city of a data set's name: the part before the first " · " (the whole name when
    there is none)."""
    return dataset_name.split(" · ", 1)[0]


def is_bus_route_type(route_type: int) -> bool:
    """GTFS basic type 3 and the extended types 700-799; trams (0, 900-999) and rail are not."""
    return route_type == 3 or 700 <= route_type <= 799


class DisjointAreas(DomainError):
    pass


class DatesUnavailable(DomainError):
    def __init__(self, reason: str) -> None:
        super().__init__(f"The service dates cannot be offered: {reason}")


class TripPlannerUnavailable(DomainError):
    def __init__(self) -> None:
        super().__init__("The trip planner is not ready.")


class TimetableMismatch(DomainError):
    def __init__(self) -> None:
        super().__init__("The trip planner's graph was built from another timetable.")


class BikeFeedLive(DomainError):
    def __init__(self) -> None:
        super().__init__("The trip planner reads a live bike feed, not the frozen one.")


@dataclass(frozen=True)
class BoundingBox:
    min_lon: float
    min_lat: float
    max_lon: float
    max_lat: float

    def intersection(self, other: "BoundingBox") -> "BoundingBox":
        box = BoundingBox(
            max(self.min_lon, other.min_lon),
            max(self.min_lat, other.min_lat),
            min(self.max_lon, other.max_lon),
            min(self.max_lat, other.max_lat),
        )
        if box.min_lon >= box.max_lon or box.min_lat >= box.max_lat:
            raise DisjointAreas("The timetable's stops and the street extract do not overlap.")
        return box

    def to_geojson_polygon(self) -> dict[str, object]:
        """A closed ring, longitude first, counter-clockwise."""
        ring = [
            [self.min_lon, self.min_lat],
            [self.max_lon, self.min_lat],
            [self.max_lon, self.max_lat],
            [self.min_lon, self.max_lat],
            [self.min_lon, self.min_lat],
        ]
        return {"type": "Polygon", "coordinates": [ring]}


@dataclass(frozen=True)
class Preset:
    centre_lat: float
    centre_lon: float
    radius_m: int


@dataclass(frozen=True)
class RoutingMoment:
    date: date
    time: time
    arrive_by: bool
    provisional: bool


@dataclass(frozen=True)
class GtfsSnapshot:
    file: str
    sha256: str
    source_sha256: str
    valid_from: date
    valid_to: date
    timezone: str
    operator: str | None = None


@dataclass(frozen=True)
class GbfsSnapshot:
    file: str
    sha256: str
    source_url: str
    fetched_at: datetime


@dataclass(frozen=True)
class BusShapes:
    """Whether the GTFS copy holds shapes of the bus trips drawn on the streets, and why not."""

    status: Literal["generated", "none"]
    reason: str | None
    tool_image: str | None

    @classmethod
    def generated(cls, tool_image: str) -> "BusShapes":
        return cls("generated", None, tool_image)

    @classmethod
    def none(cls, reason: str, tool_image: str | None) -> "BusShapes":
        if not reason:
            raise ValueError("Bus shapes recorded as none need a reason.")
        return cls("none", reason, tool_image)


@dataclass(frozen=True)
class CityDataset:
    id: str
    name: str
    gtfs: GtfsSnapshot
    gbfs: GbfsSnapshot
    available_area: BoundingBox
    preset: Preset
    routing_moment: RoutingMoment
    bus_shapes: BusShapes
    created_at: datetime
    # The dates on which the timetable has service, sorted; None until they are computed.
    service_dates: tuple[date, ...] | None = None


GENEVA_PRESET = Preset(centre_lat=46.20565363888243, centre_lon=6.148903476290692, radius_m=3000)
# Provisional until the author answers follow-up Q-29.
GENEVA_ROUTING_MOMENT = RoutingMoment(
    date=date(2025, 3, 10), time=time(8, 30), arrive_by=True, provisional=True
)


_WEEKDAYS = ("monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday")


def _gtfs_day(value: str | None, file: str, index: int, field: str) -> date:
    try:
        return datetime.strptime((value or "").strip(), "%Y%m%d").date()
    except ValueError:
        raise ValueError(f"Row {index + 1} of {file} has no valid {field}.") from None


def _flag(value: str | None, file: str, index: int, field: str) -> bool:
    text = (value or "").strip()
    if text not in ("0", "1"):
        raise ValueError(f"Row {index + 1} of {file} has no valid {field}.")
    return text == "1"


def service_dates(
    calendar_rows: Iterable[Mapping[str, str]], calendar_date_rows: Iterable[Mapping[str, str]]
) -> frozenset[date]:
    """The dates on which at least one service of the timetable runs.

    A service runs on the days of its `calendar.txt` row whose weekday flag is set, from its
    `start_date` to its `end_date`, plus its `calendar_dates.txt` additions (`exception_type`
    1), minus its removals (`exception_type` 2). A removal removes the date for its own service
    only. Raises ValueError naming the file and the row that cannot be read.
    """
    by_service: dict[str, set[date]] = {}
    for index, row in enumerate(calendar_rows):
        start = _gtfs_day(row.get("start_date"), "calendar.txt", index, "start_date")
        end = _gtfs_day(row.get("end_date"), "calendar.txt", index, "end_date")
        flags = [_flag(row.get(name), "calendar.txt", index, name) for name in _WEEKDAYS]
        days = by_service.setdefault(row.get("service_id") or "", set())
        # Counted, not stepped past `end`: an `end_date` of 99991231 must not overflow.
        for offset in range((end - start).days + 1):
            day = start + timedelta(days=offset)
            if flags[day.weekday()]:
                days.add(day)
    removals: list[tuple[str, date]] = []
    for index, row in enumerate(calendar_date_rows):
        service = row.get("service_id") or ""
        day = _gtfs_day(row.get("date"), "calendar_dates.txt", index, "date")
        kind = (row.get("exception_type") or "").strip()
        if kind == "1":
            by_service.setdefault(service, set()).add(day)
        elif kind == "2":
            removals.append((service, day))
        else:
            raise ValueError(f"Row {index + 1} of calendar_dates.txt has no valid exception_type.")
    for service, day in removals:
        by_service.get(service, set()).discard(day)
    return frozenset().union(*by_service.values())


def dataset_id_for(slug: str, import_date: date, taken: Collection[str]) -> str:
    """`geneva-2026-11-26`, then `-2`, `-3`, ... when the id is taken."""
    base = f"{slug}-{import_date.isoformat()}"
    if base not in taken:
        return base
    suffix = 2
    while f"{base}-{suffix}" in taken:
        suffix += 1
    return f"{base}-{suffix}"


def city_data_status(count: int) -> ComponentStatus:
    if count > 0:
        return ComponentStatus.ready(ComponentName.CITY_DATA)
    return no_city_data_status()
