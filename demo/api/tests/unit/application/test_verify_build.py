import threading
from collections.abc import Callable
from dataclasses import replace
from pathlib import Path

import pytest

from pricing_demo.application.errors import VersionNotBuilt
from pricing_demo.application.use_cases.record_pair_constants import RecordPairConstants
from pricing_demo.application.use_cases.verify_build import VerifyBuild
from pricing_demo.domain.build_verification import report_lines
from pricing_demo.domain.city_instances import InstanceVersionNotFound
from pricing_demo.domain.pair_constants import BASELINE_RULE_ID, PairConstant
from pricing_demo.domain.runs import StepName
from pricing_demo.infrastructure.artifact_store.local import LocalArtifactStore
from pricing_demo.infrastructure.fakes.candidate_pairs import FakeCandidatePairs
from pricing_demo.infrastructure.fakes.city_preparation import FakeCityPreparation, hub_pairs
from pricing_demo.infrastructure.fakes.fake_settings import InMemoryFakeSettings
from pricing_demo.infrastructure.fakes.pair_constants import InMemoryPairConstants
from pricing_demo.infrastructure.fakes.scratch_builds import FakeScratchBuilds
from tests.support.builds import SLUG, MemoryBuilds, build_fake_city

VERSION = f"{SLUG}.v1"
FAILURES = [
    {
        "origin_hub": "H1",
        "destination_hub": "H4",
        "query": "pt_bike",
        "kind": "no_route",
        "message": "no path",
    }
]


class Rig:
    def __init__(
        self,
        tmp_path: Path,
        stored_failures: list[dict[str, str]] | None = None,
        alter: Callable[[list[PairConstant]], list[PairConstant]] | None = None,
        pairs: FakeCandidatePairs | None = None,
    ) -> None:
        self.tmp_path = tmp_path
        self.builds = MemoryBuilds()
        self.builds.add_draft()
        self.run_id = build_fake_city(self.builds, tmp_path, stored_failures or [])
        self.settings = InMemoryFakeSettings()
        self.scratch = FakeScratchBuilds(tmp_path)
        # The constants the worker stores after the fake build; `alter` changes them first.
        recorded = InMemoryPairConstants()
        RecordPairConstants(
            self.builds.instances, self.builds.artifacts, FakeCandidatePairs(), recorded
        ).execute(VERSION)
        rows = list(recorded.of_version(VERSION))
        self.constants = InMemoryPairConstants()
        self.constants.add(VERSION, alter(rows) if alter else rows, BASELINE_RULE_ID)
        self.use_case = VerifyBuild(
            self.builds.instances,
            self.builds.datasets,
            self.builds.artifacts,
            LocalArtifactStore(tmp_path),
            self.builds.route_failures,
            FakeCityPreparation(self.settings, self.builds.waiter),
            self.scratch,
            pairs or FakeCandidatePairs(),
            self.constants,
        )

    def snapshot(self) -> tuple[object, ...]:
        artifacts = self.builds.artifacts
        links = artifacts.links_of(VERSION)
        return (
            dict(links),
            [artifacts.get(key) for key in links.values()],
            self.builds.route_failures.of_run(self.run_id),
            list(self.constants.of_version(VERSION)),
        )

    def folders(self) -> list[Path]:
        verify = self.tmp_path / "verify"
        return list(verify.iterdir()) if verify.exists() else []


def test_a_version_built_by_the_fake_verifies_as_a_match(tmp_path: Path) -> None:
    rig = Rig(tmp_path)

    result = rig.use_case.execute(VERSION, threading.Event())

    assert result.failure is None
    assert result.comparison is not None
    assert result.comparison.matches
    assert len(rig.scratch.removed) == 1
    assert rig.folders() == []


def test_a_build_with_route_failures_set_compares_area_and_hubs_by_files_and_matches(
    tmp_path: Path,
) -> None:
    rig = Rig(tmp_path, FAILURES)
    rig.settings.set_pricing_model({"route_failures": FAILURES})

    result = rig.use_case.execute(VERSION, threading.Event())

    assert result.comparison is not None
    assert result.comparison.matches
    # A build has no routes step for the failures to reach: its two steps compare their files.
    assert [item.step for item in result.comparison.steps] == [StepName.AREA, StepName.HUBS]
    assert not any(item.by_pairs for item in result.comparison.steps)


def test_route_failures_set_for_the_rebuild_leave_its_comparison_unchanged(
    tmp_path: Path,
) -> None:
    rig = Rig(tmp_path)
    rig.settings.set_pricing_model({"route_failures": FAILURES})

    result = rig.use_case.execute(VERSION, threading.Event())

    assert result.comparison is not None
    assert result.comparison.matches
    assert [item.step for item in result.comparison.steps] == [StepName.AREA, StepName.HUBS]
    assert not any(item.by_pairs for item in result.comparison.steps)


def test_an_unknown_version_is_refused(tmp_path: Path) -> None:
    rig = Rig(tmp_path)

    with pytest.raises(InstanceVersionNotFound):
        rig.use_case.execute("nope.v1", threading.Event())

    assert rig.folders() == []


def test_a_version_whose_steps_are_not_all_linked_is_refused(tmp_path: Path) -> None:
    rig = Rig(tmp_path)
    rig.builds.artifacts.drop_links(VERSION)

    with pytest.raises(VersionNotBuilt):
        rig.use_case.execute(VERSION, threading.Event())

    assert rig.folders() == []


def test_a_step_that_fails_in_the_rebuild_is_reported_with_its_code(tmp_path: Path) -> None:
    rig = Rig(tmp_path)
    rig.settings.set_pricing_model(
        {"fail_at": {"step": "hubs", "code": "trip_planner_unreachable"}}
    )
    before = rig.snapshot()

    result = rig.use_case.execute(VERSION, threading.Event())

    assert result.comparison is None
    assert result.failure is not None
    assert result.failure[:2] == (StepName.HUBS, "trip_planner_unreachable")
    assert result.failure[2]
    assert len(rig.scratch.removed) == 1
    assert rig.folders() == []
    assert rig.snapshot() == before


def test_a_stopped_rebuild_is_a_failure_and_leaves_no_folder(tmp_path: Path) -> None:
    rig = Rig(tmp_path)
    stop = threading.Event()
    stop.set()

    result = rig.use_case.execute(VERSION, stop)

    assert result.failure is not None
    assert result.failure[0] is StepName.AREA
    assert rig.folders() == []


def test_the_rebuild_does_not_change_what_is_stored(tmp_path: Path) -> None:
    rig = Rig(tmp_path, FAILURES)
    before = rig.snapshot()

    rig.use_case.execute(VERSION, threading.Event())

    assert rig.snapshot() == before
    assert not (tmp_path / "runs" / f"verify-{rig.scratch.removed[0].name}").exists()


def test_the_pair_constants_drawn_from_the_rebuilt_hubs_match_the_stored_rows(
    tmp_path: Path,
) -> None:
    rig = Rig(tmp_path)

    result = rig.use_case.execute(VERSION, threading.Event())

    assert result.comparison is not None
    constants = result.comparison.constants
    assert constants is not None
    assert constants.matches
    assert constants.compared == 24
    lines = report_lines(VERSION, result.comparison)
    assert lines[-2] == "pair constants: match (24 pairs compared)"
    assert lines[-1] == f"verify-build {VERSION}: match"


def test_a_stored_baseline_that_was_altered_differs_and_names_its_pair(tmp_path: Path) -> None:
    def altered(rows: list[PairConstant]) -> list[PairConstant]:
        return [replace(rows[0], baseline=rows[0].baseline + 1), *rows[1:]]

    rig = Rig(tmp_path, alter=altered)
    first = rig.constants.of_version(VERSION)[0]

    result = rig.use_case.execute(VERSION, threading.Event())

    assert result.comparison is not None
    assert not result.comparison.matches
    assert all(step.matches for step in result.comparison.steps)
    constants = result.comparison.constants
    assert constants is not None
    assert constants.differing == ((first.origin, first.destination),)
    lines = report_lines(VERSION, result.comparison)
    assert f"{first.origin}>{first.destination} differs" in lines[-2]
    assert lines[-1] == f"verify-build {VERSION}: differ"


def test_a_stored_pair_that_is_missing_is_only_in_the_rebuilt_build(tmp_path: Path) -> None:
    rig = Rig(tmp_path, alter=lambda rows: rows[1:])
    rebuilt_only = rig.constants.of_version(VERSION)
    all_pairs = sorted(hub_pairs())
    missing = next(
        pair
        for pair in all_pairs
        if pair not in {(item.origin, item.destination) for item in rebuilt_only}
    )

    result = rig.use_case.execute(VERSION, threading.Event())

    assert result.comparison is not None
    assert not result.comparison.matches
    constants = result.comparison.constants
    assert constants is not None
    assert constants.only_in == ((missing, "rebuilt"),)
    assert (
        f"{missing[0]}>{missing[1]} only in the rebuilt build"
        in report_lines(VERSION, result.comparison)[-2]
    )


def test_candidate_pairs_that_cannot_be_read_from_the_rebuilt_hubs_fail_the_hubs_step(
    tmp_path: Path,
) -> None:
    class Unreadable(FakeCandidatePairs):
        def pairs_in(self, hubs_folder: Path, min_distance_m: float) -> list[tuple[str, str]]:
            raise OSError(f"{hubs_folder / 'hubs.geojson'} cannot be read")

    rig = Rig(tmp_path, pairs=Unreadable())
    before = rig.snapshot()

    result = rig.use_case.execute(VERSION, threading.Event())

    assert result.comparison is None
    assert result.failure is not None
    assert result.failure[:2] == (StepName.HUBS, "stage_error")
    assert "hubs.geojson cannot be read" in result.failure[2]
    assert rig.folders() == []
    assert rig.snapshot() == before
