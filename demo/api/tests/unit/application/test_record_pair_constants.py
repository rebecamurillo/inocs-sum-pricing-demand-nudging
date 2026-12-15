import pytest

from pricing_demo.application.ports.artifacts import Artifact
from pricing_demo.application.use_cases.record_pair_constants import RecordPairConstants
from pricing_demo.domain.city_instances import InstancePeriod, InstanceVersion
from pricing_demo.domain.pair_constants import BASELINE_RULE_ID, draw_pair_constants
from pricing_demo.domain.runs import StepName
from pricing_demo.infrastructure.fakes.artifacts import InMemoryArtifacts
from pricing_demo.infrastructure.fakes.candidate_pairs import FakeCandidatePairs
from pricing_demo.infrastructure.fakes.city_instances import InMemoryCityInstances
from pricing_demo.infrastructure.fakes.city_preparation import hub_pairs
from pricing_demo.infrastructure.fakes.pair_constants import InMemoryPairConstants
from tests.support.builds import SLUG, MemoryBuilds
from tests.support.runs import T0

V1, V2 = f"{SLUG}.v1", f"{SLUG}.v2"


def no_period(version_id: str) -> InstancePeriod:
    raise AssertionError("the period is no longer stored")


class RecordingPairs(FakeCandidatePairs):
    def __init__(self) -> None:
        self.calls: list[tuple[str, float]] = []

    def pairs(self, hubs_input_key: str, min_distance_m: float) -> list[tuple[str, str]]:
        self.calls.append((hubs_input_key, min_distance_m))
        return super().pairs(hubs_input_key, min_distance_m)


class Rig:
    def __init__(self, fail_for: tuple[str, ...] = ()) -> None:
        builds = MemoryBuilds()
        self.first = builds.add_draft()
        self.instances: InMemoryCityInstances = builds.instances
        self.artifacts: InMemoryArtifacts = builds.artifacts
        self.pairs = RecordingPairs()
        self.store = InMemoryPairConstants(fail_for)
        self.use_case = RecordPairConstants(self.instances, self.artifacts, self.pairs, self.store)

    def built(self, version_id: str, hubs_key: str = "hubs-1") -> None:
        """A sealed version whose hubs step is linked: `done` by its own build or `kept` from
        another version's, the link is the same either way."""
        if self.instances.get_version(version_id) is None:
            self.instances.create_draft(SLUG, V1, self.first.parameters, T0, no_period)
        self.instances.seal(version_id, T0)
        if self.artifacts.get(hubs_key) is None:
            self.artifacts.add(
                Artifact(hubs_key, StepName.HUBS, {}, (), f"artifacts/hubs/{hubs_key}", "f", T0)
            )
        self.artifacts.link(version_id, StepName.HUBS, hubs_key)

    def version(self, version_id: str) -> InstanceVersion:
        found = self.instances.get_version(version_id)
        assert found is not None
        return found


def test_a_built_version_gets_one_row_per_candidate_pair_with_the_rule() -> None:
    rig = Rig()
    rig.built(V1)

    rig.use_case.execute(V1)

    parameters = rig.version(V1).parameters
    expected = draw_pair_constants(
        parameters.seed,
        hub_pairs(),
        (parameters.min_demand, parameters.max_demand),
        (parameters.min_park_time_min, parameters.max_park_time_min),
    )
    assert list(rig.store.of_version(V1)) == sorted(
        expected, key=lambda item: (item.origin, item.destination)
    )
    assert rig.store.rule_ids(V1) == {BASELINE_RULE_ID}
    assert rig.pairs.calls == [("hubs-1", parameters.min_od_distance_m)]


def test_a_version_whose_hubs_were_kept_from_another_build_is_recorded_too() -> None:
    rig = Rig()
    rig.built(V1, "shared-hubs")
    rig.built(V2, "shared-hubs")

    rig.use_case.execute(V2)

    assert len(rig.store.of_version(V2)) == len(hub_pairs())
    assert rig.pairs.calls == [("shared-hubs", rig.version(V2).parameters.min_od_distance_m)]


def test_a_version_with_rows_is_left_as_it_is() -> None:
    rig = Rig()
    rig.built(V1)
    rig.use_case.execute(V1)
    before = list(rig.store.of_version(V1))

    rig.use_case.execute(V1)

    assert list(rig.store.of_version(V1)) == before
    assert len(rig.pairs.calls) == 1


def test_a_version_without_a_hubs_link_gets_no_row() -> None:
    rig = Rig()
    rig.instances.seal(V1, T0)

    rig.use_case.execute(V1)

    assert not rig.store.has(V1)
    assert rig.pairs.calls == []


def test_the_backfill_writes_the_built_versions_without_rows_only() -> None:
    rig = Rig()
    rig.built(V1)
    rig.use_case.execute(V1)
    rig.built(V2)
    before = list(rig.store.of_version(V1))

    rig.use_case.backfill()

    assert list(rig.store.of_version(V1)) == before
    assert len(rig.store.of_version(V2)) == len(hub_pairs())
    assert len(rig.pairs.calls) == 2


def test_the_backfill_skips_drafts_and_versions_never_built() -> None:
    rig = Rig()

    rig.use_case.backfill()
    rig.instances.seal(V1, T0)
    rig.use_case.backfill()

    assert not rig.store.has(V1)
    assert rig.pairs.calls == []


def test_a_version_that_fails_in_the_backfill_is_logged_and_the_others_are_written(
    caplog: pytest.LogCaptureFixture,
) -> None:
    rig = Rig(fail_for=(V1,))
    rig.built(V1)
    rig.built(V2)

    rig.use_case.backfill()

    assert not rig.store.has(V1)
    assert rig.store.has(V2)
    assert V1 in caplog.text
