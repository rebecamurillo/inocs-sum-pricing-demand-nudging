"""The trip planner's graph: the service window it is built for and what it was built from."""

import hashlib
import json
import math
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import date, datetime

from pricing_demo.domain.city_datasets import GtfsSnapshot

# OpenTripPlanner's container mounts `otp/data/` at `/var/opentripplanner/`: the frozen feed
# written to `otp/data/gbfs/` is read there, never from the internet.
FROZEN_GBFS_DIR_URL = "file:///var/opentripplanner/gbfs/"
FROZEN_GBFS_URL = f"{FROZEN_GBFS_DIR_URL}gbfs.json"
GBFS_VERSION = "2.3"
GBFS_TTL_S = 86400
_GBFS_FEEDS = ("station_information", "station_status", "system_information")
_SYSTEM_INFORMATION = {
    "system_id": "frozen-stations",
    "language": "en",
    "name": "Bike stations snapshot",
    "timezone": "Europe/Zurich",
}


@dataclass(frozen=True)
class ServiceWindow:
    """The first and last day OpenTripPlanner keeps services for."""

    start: date
    end: date

    def __post_init__(self) -> None:
        if self.end < self.start:
            raise ValueError(
                f"The service window ends ({self.end}) before it starts ({self.start})."
            )

    @classmethod
    def of(cls, gtfs: GtfsSnapshot) -> "ServiceWindow":
        return cls(gtfs.valid_from, gtfs.valid_to)

    def build_config(self) -> dict[str, str]:
        return {
            "transitServiceStart": self.start.isoformat(),
            "transitServiceEnd": self.end.isoformat(),
        }


def service_window(manifest: Mapping[str, object]) -> ServiceWindow | None:
    """The window of the manifest's build config (`transitServiceStart`, `transitServiceEnd`);
    None when it is absent, not a mapping, either day is missing or not an ISO date, or the
    end is before the start. Never raises."""
    config = manifest.get("build_config")
    if not isinstance(config, Mapping):
        return None
    start = _iso_day(config.get("transitServiceStart"))
    end = _iso_day(config.get("transitServiceEnd"))
    if start is None or end is None or end < start:
        return None
    return ServiceWindow(start, end)


def _iso_day(value: object) -> date | None:
    if not isinstance(value, str):
        return None
    try:
        return date.fromisoformat(value)
    except ValueError:
        return None


def dates_in_window(service_dates: Iterable[date], window: ServiceWindow) -> tuple[date, ...]:
    """The service dates d with start <= d <= end, sorted."""
    return tuple(sorted(day for day in service_dates if window.start <= day <= window.end))


def router_config() -> dict[str, object]:
    """Where the trip planner reads the shared bikes from while it serves: the frozen feed
    written next to the graph. Without it no trip has a bike leg."""
    return {
        "updaters": [
            {
                "type": "vehicle-rental",
                "sourceType": "gbfs",
                "url": FROZEN_GBFS_URL,
                "frequency": "1m",
            }
        ]
    }


@dataclass(frozen=True)
class GbfsStation:
    """One station of the data set's snapshot, as the frozen feed publishes it."""

    station_id: str
    name: str
    lat: float
    lon: float
    capacity: int


def gbfs_stations(station_information: object) -> tuple[GbfsStation, ...]:
    """The stations of a GBFS `station_information` document, in its order.

    Raises ValueError naming the station (or the problem) when a field is missing or odd.
    """
    data = station_information.get("data") if isinstance(station_information, dict) else None
    stations = data.get("stations") if isinstance(data, dict) else None
    if not isinstance(stations, list):
        raise ValueError("The station_information document has no data.stations list.")
    return tuple(_gbfs_station(index, item) for index, item in enumerate(stations))


def _gbfs_station(index: int, item: object) -> GbfsStation:
    if not isinstance(item, dict):
        raise ValueError(f"Station {index} of station_information is not an object.")
    label = item.get("station_id", f"at position {index}")
    station_id, name = item.get("station_id"), item.get("name")
    lat, lon, capacity = _number(item.get("lat")), _number(item.get("lon")), item.get("capacity")
    if not isinstance(station_id, str) or not isinstance(name, str):
        raise ValueError(f"Station {label} of station_information has no station_id or name.")
    if lat is None or lon is None:
        raise ValueError(f"Station {label} of station_information has no lat or lon.")
    if not isinstance(capacity, int) or isinstance(capacity, bool):
        raise ValueError(f"Station {label} of station_information has no capacity.")
    return GbfsStation(station_id, name, lat, lon, capacity)


def _number(value: object) -> float | None:
    # `json.loads` accepts NaN and Infinity; written back they would make the feed invalid JSON.
    if isinstance(value, bool) or not isinstance(value, int | float) or not math.isfinite(value):
        return None
    return float(value)


def frozen_gbfs_feed(stations: Sequence[GbfsStation], written_at: datetime) -> dict[str, bytes]:
    """The four files of a GBFS 2.3 feed publishing the snapshot's stations, by file name.

    Every station is installed, renting and returning, with bikes and docks at capacity: the
    routes depend on where the stations are, never on the bikes of the moment. The same
    stations and time always give the same bytes.
    """

    def document(data: object) -> bytes:
        content = {
            "last_updated": int(written_at.timestamp()),
            "ttl": GBFS_TTL_S,
            "version": GBFS_VERSION,
            "data": data,
        }
        # The form the graph folder writes its other JSON files in.
        return (json.dumps(content, indent=2, sort_keys=True) + "\n").encode("utf-8")

    feeds = [{"name": name, "url": f"{FROZEN_GBFS_DIR_URL}{name}.json"} for name in _GBFS_FEEDS]
    return {
        "gbfs.json": document({"en": {"feeds": feeds}}),
        "station_information.json": document(
            {
                "stations": [
                    {
                        "station_id": station.station_id,
                        "name": station.name,
                        "lat": station.lat,
                        "lon": station.lon,
                        "capacity": station.capacity,
                    }
                    for station in stations
                ]
            }
        ),
        "station_status.json": document(
            {
                "stations": [
                    {
                        "station_id": station.station_id,
                        "is_installed": True,
                        "is_renting": True,
                        "is_returning": True,
                        "last_reported": int(written_at.timestamp()),
                        "num_bikes_available": station.capacity,
                        "num_docks_available": station.capacity,
                    }
                    for station in stations
                ]
            }
        ),
        "system_information.json": document(dict(_SYSTEM_INFORMATION)),
    }


def gbfs_feed_sha256(files: Mapping[str, bytes]) -> str:
    """One sha256 over the feed's bytes, file after file in name order."""
    digest = hashlib.sha256()
    for name in sorted(files):
        digest.update(files[name])
    return digest.hexdigest()


def bike_feed_is_frozen(manifest: Mapping[str, object]) -> bool:
    """True when the manifest's router config reads the shared bikes from the frozen feed."""
    router = manifest.get("router_config")
    updaters = router.get("updaters") if isinstance(router, Mapping) else None
    if not isinstance(updaters, list):
        return False
    return any(
        isinstance(item, Mapping)
        and item.get("type") == "vehicle-rental"
        and item.get("url") == FROZEN_GBFS_URL
        for item in updaters
    )


@dataclass(frozen=True)
class GraphManifest:
    """What a graph was built from and is served with; written next to it after a successful
    build. The routes step's input key hashes it: a changed feed is never served old routes."""

    otp_image: str
    dataset_id: str
    gtfs_sha256: str
    osm_file: str
    osm_sha256: str
    build_config: Mapping[str, str]
    router_config: Mapping[str, object]
    gbfs_feed_sha256: str

    def to_json(self) -> dict[str, object]:
        return {
            "otp_image": self.otp_image,
            "dataset_id": self.dataset_id,
            "gtfs_sha256": self.gtfs_sha256,
            "osm_file": self.osm_file,
            "osm_sha256": self.osm_sha256,
            "build_config": dict(self.build_config),
            "router_config": dict(self.router_config),
            "gbfs_feed_sha256": self.gbfs_feed_sha256,
        }


@dataclass(frozen=True)
class GraphFingerprint:
    """The manifest and the hash of `graph.obj` the worker reports; null when unknown."""

    manifest: Mapping[str, object] | None
    graph_sha256: str | None

    def details(self) -> dict[str, object]:
        return {"graph_manifest": self.manifest, "graph_sha256": self.graph_sha256}


def timetable_matches(manifest: Mapping[str, object], gtfs: GtfsSnapshot) -> bool:
    """True when the graph was built from the data set's own timetable (its copy's hash)."""
    return manifest.get("gtfs_sha256") == gtfs.sha256
