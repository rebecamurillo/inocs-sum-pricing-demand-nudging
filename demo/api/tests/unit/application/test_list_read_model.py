import inspect
from pathlib import Path

import pytest

import pricing_demo.domain.city_instances as city_instances
from pricing_demo.application.use_cases.list_hub_pairs import ListHubPairs
from pricing_demo.application.use_cases.list_hubs import ListHubs
from pricing_demo.application.use_cases.list_route_failures import ListRouteFailures
from pricing_demo.application.use_cases.list_route_pairs import ListRoutePairs
from pricing_demo.application.use_cases.list_stations import ListStations
from pricing_demo.domain.city_instances import InstanceVersionNotFound
from pricing_demo.domain.runs import Run, RunNotFound, RunState, StepName
from tests.support.builds import MemoryBuilds, build_fake_city
from tests.support.pricing_runs import PricingRig

TRAVELLERS = StepName.TRAVELLERS_AND_BIKES

FAILURE = {
    "origin_hub": "H1",
    "destination_hub": "H2",
    "query": "car",
    "kind": "no_route",
    "message": "no car route",
}


class Rig:
    def __init__(self) -> None:
        self.builds = MemoryBuilds()
        self.builds.add_draft()
        args = (self.builds.instances, self.builds.artifacts, self.builds.read_model)
        self.stations = ListStations(*args)
        self.hubs = ListHubs(*args)
        self.hub_pairs = ListHubPairs(*args)
        self.route_pairs = ListRoutePairs(*args)
        self.failures = ListRouteFailures(self.builds.runs, self.builds.route_failures)


def test_a_built_version_lists_its_stations_hubs_and_pairs(tmp_path: Path) -> None:
    rig = Rig()
    build_fake_city(rig.builds, tmp_path)

    assert len(rig.stations.execute("geneva-3km.v1")) == 42
    assert len(rig.hubs.execute("geneva-3km.v1")) == 6
    # A build links area and hubs: its hub pairs belong to each slot's travellers.
    assert rig.hub_pairs.execute("geneva-3km.v1") == []


def day_run_rig(
    tmp_path: Path, failures: list[dict[str, str]] | None = None
) -> tuple[PricingRig, Run]:
    """A built version and one day run of a version on it."""
    rig = PricingRig(tmp_path, route_failures=failures or [])
    return rig, rig.run(rig.version())


def slot_key(rig: PricingRig, run: Run, step: StepName) -> str:
    key = rig.step(run, step).input_key
    assert key is not None
    return key


def test_a_version_seeded_as_a_four_step_build_lists_its_24_hub_pairs(tmp_path: Path) -> None:
    rig, run = day_run_rig(tmp_path)
    builds = rig.rig
    hub_pairs = ListHubPairs(builds.instances, builds.artifacts, builds.read_model)
    assert hub_pairs.execute("geneva-3km.v1") == []

    builds.artifacts.link(
        "geneva-3km.v1", StepName.TRAVELLERS_AND_BIKES, slot_key(rig, run, TRAVELLERS)
    )

    assert len(hub_pairs.execute("geneva-3km.v1")) == 24


def test_a_built_version_lists_no_routed_pair_and_a_slot_reads_its_own(tmp_path: Path) -> None:
    rig, run = day_run_rig(tmp_path)
    builds = rig.rig
    route_pairs = ListRoutePairs(builds.instances, builds.artifacts, builds.read_model)

    assert route_pairs.execute("geneva-3km.v1") == []
    # A slot's routed pairs are read through its `slot_steps` routes row.
    slot_routes = builds.artifacts.links_of_slot(rig.step(run, StepName.ROUTES).slot or "")
    pairs = builds.read_model.route_pairs(slot_routes[StepName.ROUTES])
    assert len(pairs) == 24
    assert pairs[0].origin_hub == "H1"
    # A version built with a routes step before the day runs lists its pairs as before.
    builds.artifacts.link("geneva-3km.v1", StepName.ROUTES, slot_key(rig, run, StepName.ROUTES))
    assert len(route_pairs.execute("geneva-3km.v1")) == 24


def test_a_version_not_built_has_no_route_pairs_and_an_unknown_one_is_not_found() -> None:
    rig = Rig()

    assert rig.route_pairs.execute("geneva-3km.v1") == []
    with pytest.raises(InstanceVersionNotFound):
        rig.route_pairs.execute("nope.v1")


def test_a_version_that_is_not_built_has_nothing_to_list() -> None:
    rig = Rig()

    assert rig.stations.execute("geneva-3km.v1") == []
    assert rig.hubs.execute("geneva-3km.v1") == []
    assert rig.hub_pairs.execute("geneva-3km.v1") == []


def test_an_unknown_version_is_not_found() -> None:
    rig = Rig()

    for call in (
        lambda: rig.stations.execute("nope.v1"),
        lambda: rig.hubs.execute("nope.v1"),
        lambda: rig.hub_pairs.execute("nope.v1"),
    ):
        with pytest.raises(InstanceVersionNotFound):
            call()


def test_the_hub_pairs_take_no_period() -> None:
    assert list(inspect.signature(ListHubPairs.execute).parameters) == ["self", "version_id"]
    assert not hasattr(city_instances, "PeriodNotFound")


def test_a_build_has_no_route_failure_and_a_day_runs_come_with_their_slot(
    tmp_path: Path,
) -> None:
    rig, run = day_run_rig(tmp_path, [FAILURE])
    builds = rig.rig
    failures = ListRouteFailures(builds.runs, builds.route_failures)
    build = next(
        run for run in builds.runs.list_by_states(list(RunState)) if run.steps[0].slot is None
    )

    # A build has no routes step.
    assert failures.execute(build.id) == []
    ((failure, slot),) = failures.execute(run.id)
    assert (failure.origin_hub, failure.query, failure.kind, failure.attempts) == (
        "H1",
        "car",
        "no_route",
        1,
    )
    assert slot == f"{run.subject.id}.0830"


def test_an_unknown_run_is_not_found() -> None:
    with pytest.raises(RunNotFound):
        Rig().failures.execute("run-9")


def test_a_run_without_failures_lists_none(tmp_path: Path) -> None:
    rig = Rig()
    run_id = build_fake_city(rig.builds, tmp_path)

    assert rig.failures.execute(run_id) == []
