import hashlib
import json
from datetime import UTC, date, datetime

import pytest

from pricing_demo.domain.city_datasets import GtfsSnapshot
from pricing_demo.domain.trip_planner_graph import (
    FROZEN_GBFS_URL,
    GbfsStation,
    GraphFingerprint,
    GraphManifest,
    ServiceWindow,
    bike_feed_is_frozen,
    dates_in_window,
    frozen_gbfs_feed,
    gbfs_feed_sha256,
    gbfs_stations,
    router_config,
    service_window,
    timetable_matches,
)
from pricing_demo.infrastructure.fakes.graph_fingerprints import FAKE_GRAPH_MANIFEST

FEED_NAMES = [
    "gbfs.json",
    "station_information.json",
    "station_status.json",
    "system_information.json",
]


def snapshot(valid_from: date, valid_to: date) -> GtfsSnapshot:
    return GtfsSnapshot("f.zip", "a", "b", valid_from, valid_to, "Europe/Zurich")


def test_the_build_config_is_the_validity_of_the_feed() -> None:
    window = ServiceWindow.of(snapshot(date(2024, 12, 15), date(2025, 12, 13)))

    assert window.build_config() == {
        "transitServiceStart": "2024-12-15",
        "transitServiceEnd": "2025-12-13",
    }


def test_a_one_day_feed_is_a_window() -> None:
    day = date(2025, 3, 10)

    assert ServiceWindow.of(snapshot(day, day)).build_config()["transitServiceEnd"] == "2025-03-10"


def test_an_end_before_the_start_is_refused() -> None:
    with pytest.raises(ValueError, match="before"):
        ServiceWindow(date(2025, 1, 2), date(2025, 1, 1))


def test_router_config_points_the_rental_updater_at_the_frozen_feed() -> None:
    assert FROZEN_GBFS_URL == "file:///var/opentripplanner/gbfs/gbfs.json"
    assert router_config() == {
        "updaters": [
            {
                "type": "vehicle-rental",
                "sourceType": "gbfs",
                "url": FROZEN_GBFS_URL,
                "frequency": "1m",
            }
        ]
    }


def test_graph_manifest_records_the_feed_hash() -> None:
    manifest = GraphManifest(
        otp_image="img:1",
        dataset_id="geneva-2026-11-26",
        gtfs_sha256="g",
        osm_file="geneva.osm.pbf",
        osm_sha256="o",
        build_config={"transitServiceStart": "2024-12-15", "transitServiceEnd": "2025-12-13"},
        router_config={"updaters": []},
        gbfs_feed_sha256="f",
    )

    assert manifest.to_json() == {
        "otp_image": "img:1",
        "dataset_id": "geneva-2026-11-26",
        "gtfs_sha256": "g",
        "osm_file": "geneva.osm.pbf",
        "osm_sha256": "o",
        "build_config": {"transitServiceStart": "2024-12-15", "transitServiceEnd": "2025-12-13"},
        "router_config": {"updaters": []},
        "gbfs_feed_sha256": "f",
    }


def test_the_fingerprint_details_hold_the_manifest_and_the_hash() -> None:
    assert GraphFingerprint({"a": 1}, "h").details() == {
        "graph_manifest": {"a": 1},
        "graph_sha256": "h",
    }


def test_the_details_without_a_manifest_are_null() -> None:
    assert GraphFingerprint(None, None).details() == {
        "graph_manifest": None,
        "graph_sha256": None,
    }


def test_a_graph_built_from_the_datasets_timetable_matches() -> None:
    gtfs = GtfsSnapshot("f.zip", "abc", "b", date(2025, 1, 1), date(2025, 2, 1), "Europe/Zurich")

    assert timetable_matches({"gtfs_sha256": "abc"}, gtfs) is True
    assert timetable_matches({"gtfs_sha256": "other"}, gtfs) is False
    assert timetable_matches({}, gtfs) is False


STATIONS = (
    GbfsStation("ge-001", "Cornavin", 46.2102, 6.1424, 12),
    GbfsStation("ge-002", "Plainpalais", 46.1979, 6.1403, 10),
)
WRITTEN_AT = datetime(2026, 11, 26, 9, 0, tzinfo=UTC)


def test_frozen_gbfs_feed_meets_the_content_contract() -> None:
    files = frozen_gbfs_feed(STATIONS, WRITTEN_AT)

    assert sorted(files) == FEED_NAMES
    content = {name: json.loads(data.decode("utf-8")) for name, data in files.items()}
    for name in FEED_NAMES:
        assert content[name]["version"] == "2.3"
        assert content[name]["ttl"] == 86400
        assert content[name]["last_updated"] == int(WRITTEN_AT.timestamp())
        assert files[name].endswith(b"}\n")
    assert content["gbfs.json"]["data"] == {
        "en": {
            "feeds": [
                {
                    "name": "station_information",
                    "url": "file:///var/opentripplanner/gbfs/station_information.json",
                },
                {
                    "name": "station_status",
                    "url": "file:///var/opentripplanner/gbfs/station_status.json",
                },
                {
                    "name": "system_information",
                    "url": "file:///var/opentripplanner/gbfs/system_information.json",
                },
            ]
        }
    }
    assert content["system_information.json"]["data"] == {
        "system_id": "frozen-stations",
        "language": "en",
        "name": "Bike stations snapshot",
        "timezone": "Europe/Zurich",
    }
    assert content["station_information.json"]["data"]["stations"] == [
        {"station_id": "ge-001", "name": "Cornavin", "lat": 46.2102, "lon": 6.1424, "capacity": 12},
        {
            "station_id": "ge-002",
            "name": "Plainpalais",
            "lat": 46.1979,
            "lon": 6.1403,
            "capacity": 10,
        },
    ]
    status = content["station_status.json"]["data"]["stations"]
    assert [item["station_id"] for item in status] == ["ge-001", "ge-002"]
    for item, station in zip(status, STATIONS, strict=True):
        assert item["is_installed"] is True
        assert item["is_renting"] is True
        assert item["is_returning"] is True
        assert item["num_bikes_available"] == station.capacity
        assert item["num_docks_available"] == station.capacity
    assert frozen_gbfs_feed(STATIONS, WRITTEN_AT) == files


def test_the_feed_is_serialised_as_sorted_indented_json() -> None:
    files = frozen_gbfs_feed(STATIONS, WRITTEN_AT)

    for data in files.values():
        parsed = json.loads(data.decode("utf-8"))
        assert data == (json.dumps(parsed, indent=2, sort_keys=True) + "\n").encode("utf-8")


def test_the_feed_hash_is_one_sha256_over_the_files_in_name_order() -> None:
    files = {"b.json": b"2", "a.json": b"1", "c.json": b"3"}

    assert gbfs_feed_sha256(files) == hashlib.sha256(b"123").hexdigest()


def test_the_stations_are_read_from_a_station_information_document() -> None:
    document = {
        "data": {
            "stations": [
                {"station_id": "s1", "name": "A", "lat": 46.2, "lon": 6.1, "capacity": 5, "x": 1},
            ]
        }
    }

    assert gbfs_stations(document) == (GbfsStation("s1", "A", 46.2, 6.1, 5),)


def test_a_station_without_capacity_is_refused() -> None:
    document = {"data": {"stations": [{"station_id": "s1", "name": "A", "lat": 1, "lon": 2}]}}

    with pytest.raises(ValueError, match="s1"):
        gbfs_stations(document)


@pytest.mark.parametrize(
    ("station", "named"),
    [
        ({"station_id": "s1", "lat": 1, "lon": 2, "capacity": 3}, "s1"),
        ({"station_id": "s1", "name": "A", "lat": "1", "lon": 2, "capacity": 3}, "s1"),
        ({"station_id": "s1", "name": "A", "lat": 1, "lon": 2, "capacity": True}, "s1"),
        ({"station_id": "s1", "name": "A", "lat": float("nan"), "lon": 2, "capacity": 3}, "s1"),
        ({"station_id": "s1", "name": "A", "lat": 1, "lon": float("inf"), "capacity": 3}, "s1"),
        ({"name": "A", "lat": 1, "lon": 2, "capacity": 3}, "position 0"),
        ("s1", "Station 0"),
    ],
)
def test_a_station_with_a_missing_or_odd_field_is_refused(station: object, named: str) -> None:
    with pytest.raises(ValueError, match=named):
        gbfs_stations({"data": {"stations": [station]}})


@pytest.mark.parametrize("document", [None, [], {}, {"data": {}}, {"data": {"stations": 3}}])
def test_a_malformed_station_information_document_is_refused(document: object) -> None:
    with pytest.raises(ValueError, match="station_information"):
        gbfs_stations(document)


@pytest.mark.parametrize(
    "manifest",
    [
        {},
        {"dataset_id": "d"},
        {"router_config": None},
        {"router_config": {}},
        {"router_config": {"updaters": []}},
        {"router_config": {"updaters": "x"}},
        {"router_config": {"updaters": [None, 3]}},
        {
            "router_config": {
                "updaters": [{"type": "vehicle-rental", "url": "https://bikes.example/gbfs.json"}]
            }
        },
        {"router_config": {"updaters": [{"type": "other", "url": FROZEN_GBFS_URL}]}},
    ],
)
def test_a_manifest_naming_a_live_feed_is_not_frozen(manifest: dict[str, object]) -> None:
    assert bike_feed_is_frozen(manifest) is False


def test_a_manifest_naming_the_frozen_feed_is_frozen() -> None:
    assert bike_feed_is_frozen({"router_config": router_config()}) is True


def window_manifest(build_config: object) -> dict[str, object]:
    return {"gtfs_sha256": "0" * 64, "build_config": build_config}


def test_the_service_window_is_read_from_the_manifests_build_config() -> None:
    manifest = window_manifest(
        {"transitServiceStart": "2024-12-15", "transitServiceEnd": "2025-12-13"}
    )

    assert service_window(manifest) == ServiceWindow(date(2024, 12, 15), date(2025, 12, 13))


def test_the_fake_manifest_has_the_geneva_feeds_window() -> None:
    assert service_window(FAKE_GRAPH_MANIFEST) == ServiceWindow(
        date(2024, 12, 15), date(2025, 12, 13)
    )


def test_a_window_whose_end_is_its_start_is_one_day() -> None:
    manifest = window_manifest(
        {"transitServiceStart": "2025-03-10", "transitServiceEnd": "2025-03-10"}
    )

    assert service_window(manifest) == ServiceWindow(date(2025, 3, 10), date(2025, 3, 10))


@pytest.mark.parametrize(
    "manifest",
    [
        {"gtfs_sha256": "0" * 64},
        window_manifest(None),
        window_manifest("2024-12-15/2025-12-13"),
        window_manifest({"transitServiceStart": "2024-12-15"}),
        window_manifest({"transitServiceEnd": "2025-12-13"}),
        window_manifest({"transitServiceStart": "soon", "transitServiceEnd": "2025-12-13"}),
        window_manifest({"transitServiceStart": "2024-12-15", "transitServiceEnd": 20251213}),
        window_manifest({"transitServiceStart": "2025-12-13", "transitServiceEnd": "2024-12-15"}),
    ],
)
def test_a_manifest_without_a_readable_window_has_none(manifest: dict[str, object]) -> None:
    assert service_window(manifest) is None


def test_the_dates_in_the_window_are_sorted_with_the_bounds_included() -> None:
    window = ServiceWindow(date(2025, 3, 10), date(2025, 3, 12))
    dates = [date(2025, 3, 12), date(2025, 3, 9), date(2025, 3, 10), date(2025, 3, 13)]

    assert dates_in_window(dates, window) == (date(2025, 3, 10), date(2025, 3, 12))


def test_no_date_in_the_window_gives_none() -> None:
    window = ServiceWindow(date(2025, 3, 10), date(2025, 3, 12))

    assert dates_in_window([date(2024, 12, 1)], window) == ()
    assert dates_in_window([], window) == ()
