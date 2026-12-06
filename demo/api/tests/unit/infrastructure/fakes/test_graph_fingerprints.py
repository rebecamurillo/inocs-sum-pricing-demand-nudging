import json
from pathlib import Path

from pricing_demo.domain.trip_planner_graph import bike_feed_is_frozen, timetable_matches
from pricing_demo.infrastructure.fakes.city_datasets import fake_city_dataset
from pricing_demo.infrastructure.fakes.fake_settings import InMemoryFakeSettings
from pricing_demo.infrastructure.fakes.graph_fingerprints import (
    FAKE_GRAPH_MANIFEST,
    FakeGraphFingerprints,
)
from pricing_demo.infrastructure.trip_planner.graph_fingerprints import FileGraphFingerprints
from pricing_demo.infrastructure.worker_build_sources import WorkerBuildSources
from tests.support.runs import T0


def test_without_a_graph_the_fake_reports_a_fixed_manifest(tmp_path: Path) -> None:
    found = FakeGraphFingerprints(tmp_path).read()

    assert found.manifest == FAKE_GRAPH_MANIFEST
    assert found.graph_sha256 == "0" * 64


def test_a_graph_that_was_built_is_reported_as_it_is(tmp_path: Path) -> None:
    (tmp_path / "graph-manifest.json").write_text(json.dumps({"dataset_id": "d"}))
    (tmp_path / "graph.obj").write_bytes(b"graph")

    found = FakeGraphFingerprints(tmp_path).read()

    assert found.manifest == {"dataset_id": "d"}
    assert found.graph_sha256 != "0" * 64


def test_the_worker_sources_are_the_fingerprint_it_has_read_and_the_graph_manifest(
    tmp_path: Path,
) -> None:
    sources = WorkerBuildSources(lambda: "abc", FakeGraphFingerprints(tmp_path))

    assert sources.package_fingerprint() == "abc"
    assert sources.graph_manifest() == FAKE_GRAPH_MANIFEST


def test_the_worker_sources_know_no_manifest_when_the_graph_has_none(tmp_path: Path) -> None:
    sources = WorkerBuildSources(lambda: None, FileGraphFingerprints(tmp_path))

    assert sources.package_fingerprint() is None
    assert sources.graph_manifest() is None


def test_the_fake_settings_turn_the_bike_feed_live_and_the_timetable_other(
    tmp_path: Path,
) -> None:
    gtfs = fake_city_dataset("geneva-2026-11-26", T0).gtfs
    settings = InMemoryFakeSettings()
    fingerprints = FakeGraphFingerprints(tmp_path, settings=settings)

    assert FakeGraphFingerprints(tmp_path).read().manifest == FAKE_GRAPH_MANIFEST
    assert fingerprints.read().manifest == FAKE_GRAPH_MANIFEST
    settings.write_defaults()
    assert fingerprints.read().manifest == FAKE_GRAPH_MANIFEST
    settings.set_trip_planner_graph({"bike_feed": "frozen", "timetable": "matching"})
    assert fingerprints.read().manifest == FAKE_GRAPH_MANIFEST

    settings.set_trip_planner_graph({"bike_feed": "live", "timetable": "matching"})
    live = fingerprints.read().manifest
    assert live is not None
    assert bike_feed_is_frozen(live) is False
    assert timetable_matches(live, gtfs) is True

    settings.set_trip_planner_graph({"bike_feed": "frozen", "timetable": "other"})
    other = fingerprints.read().manifest
    assert other is not None
    assert bike_feed_is_frozen(other) is True
    assert timetable_matches(other, gtfs) is False

    settings.set_trip_planner_graph({"bike_feed": "live", "timetable": "other"})
    both = fingerprints.read().manifest
    assert both is not None
    assert (bike_feed_is_frozen(both), timetable_matches(both, gtfs)) == (False, False)
    assert bike_feed_is_frozen(FAKE_GRAPH_MANIFEST) is True
    assert timetable_matches(FAKE_GRAPH_MANIFEST, gtfs) is True

    # A graph that was built is changed in the same way.
    built = {**FAKE_GRAPH_MANIFEST, "dataset_id": "built"}
    (tmp_path / "graph-manifest.json").write_text(json.dumps(built))
    (tmp_path / "graph.obj").write_bytes(b"graph")
    found = fingerprints.read().manifest
    assert found is not None
    assert found["dataset_id"] == "built"
    assert (bike_feed_is_frozen(found), timetable_matches(found, gtfs)) == (False, False)
    settings.write_defaults()
    assert fingerprints.read().manifest == built
