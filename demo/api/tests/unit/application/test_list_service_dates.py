from dataclasses import replace
from datetime import date

import pytest

from pricing_demo.application.use_cases.list_service_dates import ListServiceDates, ServiceDates
from pricing_demo.domain.city_datasets import (
    BikeFeedLive,
    DatesUnavailable,
    TimetableMismatch,
    TripPlannerUnavailable,
)
from pricing_demo.domain.city_instances import InstanceVersionNotFound
from pricing_demo.domain.system_status import (
    LIVE_BIKE_FEED_REASON,
    ComponentName,
    ComponentStatus,
    SystemStatus,
)
from pricing_demo.domain.trip_planner_graph import ServiceWindow
from pricing_demo.infrastructure.fakes.graph_fingerprints import (
    FAKE_GRAPH_MANIFEST,
    LIVE_ROUTER_CONFIG,
    OTHER_GTFS_SHA256,
)
from tests.support.builds import MemoryBuilds, unavailable

WINDOW = ServiceWindow(date(2024, 12, 15), date(2025, 12, 13))


class Rig:
    def __init__(self) -> None:
        self.builds = MemoryBuilds()
        self.version = self.builds.add_draft()
        self.builds.sources.manifest = dict(FAKE_GRAPH_MANIFEST)
        instance = self.builds.instances.get_instance(self.version.instance_id)
        assert instance is not None
        self.dataset_id = instance.dataset_id
        self.use_case = ListServiceDates(
            self.builds.instances, self.builds.datasets, self.builds.sources, self.builds.status
        )

    def set_dates(self, dates: tuple[date, ...] | None) -> None:
        datasets = self.builds.datasets
        dataset = datasets.get(self.dataset_id)
        assert dataset is not None
        datasets.clear()
        datasets.add(replace(dataset, service_dates=dates))

    def set_manifest(self, **changes: object) -> None:
        self.builds.sources.manifest = {**FAKE_GRAPH_MANIFEST, **changes}

    def execute(self) -> ServiceDates:
        return self.use_case.execute(self.version.id)


@pytest.fixture
def rig() -> Rig:
    return Rig()


def test_the_dates_offered_are_the_service_dates_within_the_window(rig: Rig) -> None:
    rig.set_dates((date(2024, 12, 1), date(2024, 12, 15), date(2025, 3, 10), date(2025, 12, 31)))

    found = rig.execute()

    assert found == ServiceDates((date(2024, 12, 15), date(2025, 3, 10)), WINDOW)


def test_the_fake_data_sets_dates_run_from_the_windows_start_to_its_end(rig: Rig) -> None:
    found = rig.execute()

    assert (found.dates[0], found.dates[-1]) == (WINDOW.start, WINDOW.end)
    assert date(2025, 3, 10) in found.dates
    assert date(2024, 12, 1) not in found.dates
    assert found.window == WINDOW


def test_no_service_date_in_the_window_gives_an_empty_list(rig: Rig) -> None:
    rig.set_dates((date(2024, 12, 1),))

    assert rig.execute() == ServiceDates((), WINDOW)


def test_an_unknown_version_is_not_found(rig: Rig) -> None:
    with pytest.raises(InstanceVersionNotFound):
        rig.use_case.execute("nope.v1")


def test_a_trip_planner_that_is_not_ready_comes_first(rig: Rig) -> None:
    rig.builds.status.value = unavailable(ComponentName.TRIP_PLANNER)
    rig.builds.sources.manifest = None
    rig.set_dates(None)

    with pytest.raises(TripPlannerUnavailable):
        rig.execute()


def test_another_component_that_is_unavailable_does_not_matter(rig: Rig) -> None:
    rig.builds.status.value = unavailable(ComponentName.SOLVER)

    assert rig.execute().window == WINDOW


def test_no_manifest_leaves_the_dates_unavailable(rig: Rig) -> None:
    rig.builds.sources.manifest = None

    with pytest.raises(DatesUnavailable):
        rig.execute()


def test_a_manifest_of_another_timetable_is_a_mismatch(rig: Rig) -> None:
    rig.set_manifest(gtfs_sha256=OTHER_GTFS_SHA256, router_config=LIVE_ROUTER_CONFIG)

    with pytest.raises(TimetableMismatch):
        rig.execute()


def test_a_live_bike_feed_is_refused(rig: Rig) -> None:
    rig.set_manifest(router_config=LIVE_ROUTER_CONFIG, build_config={})

    with pytest.raises(BikeFeedLive):
        rig.execute()


def test_a_trip_planner_limited_by_its_live_feed_answers_bike_feed_live(rig: Rig) -> None:
    # The status reads it limited; the dates still name the cause, not "not ready".
    rig.builds.status.value = SystemStatus.of(
        ComponentStatus.limited(name, LIVE_BIKE_FEED_REASON)
        if name is ComponentName.TRIP_PLANNER
        else ComponentStatus.ready(name)
        for name in ComponentName
    )
    rig.set_manifest(router_config=LIVE_ROUTER_CONFIG)

    with pytest.raises(BikeFeedLive):
        rig.execute()


@pytest.mark.parametrize(
    "build_config",
    [
        None,
        {"transitServiceStart": "2024-12-15"},
        {"transitServiceStart": "soon", "transitServiceEnd": "2025-12-13"},
        {"transitServiceStart": "2025-12-13", "transitServiceEnd": "2024-12-15"},
    ],
    ids=["no build config", "no end", "a start that is not a date", "the end before the start"],
)
def test_a_manifest_without_a_window_leaves_the_dates_unavailable(
    rig: Rig, build_config: object
) -> None:
    if build_config is None:
        manifest = dict(FAKE_GRAPH_MANIFEST)
        del manifest["build_config"]
        rig.builds.sources.manifest = manifest
    else:
        rig.set_manifest(build_config=build_config)
    rig.set_dates(None)

    with pytest.raises(DatesUnavailable, match="window"):
        rig.execute()


def test_service_dates_not_computed_yet_leave_the_dates_unavailable(rig: Rig) -> None:
    rig.set_dates(None)

    with pytest.raises(DatesUnavailable, match="not computed"):
        rig.execute()
