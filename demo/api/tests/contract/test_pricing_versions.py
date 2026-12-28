"""The PricingVersions port: one suite, run against the fake and the PostgreSQL adapter."""

from collections.abc import Iterator
from dataclasses import dataclass, replace
from typing import Any

import pytest
from sqlalchemy import Engine

from pricing_demo.application.ports.artifacts import Artifact, Artifacts
from pricing_demo.application.ports.city_instances import CityInstances
from pricing_demo.application.ports.pricing_versions import PricingVersions
from pricing_demo.application.ports.run_repository import RunRepository
from pricing_demo.application.ports.simulations import Simulations
from pricing_demo.application.ports.solves import Solves
from pricing_demo.domain.builds import DraftChanged, RunActive
from pricing_demo.domain.city_instances import (
    CityInstance,
    InstanceVersion,
    InstanceVersionNotFound,
    VersionSealed,
    first_period,
    parameters_from_defaults,
)
from pricing_demo.domain.day_runs import plan_day_run
from pricing_demo.domain.pricing_versions import (
    DraftDay,
    DraftSlot,
    PricingVersion,
    PricingVersionNotFound,
    Slot,
    UnknownBasedOn,
    VersionDay,
    VersionState,
    new_draft_goals,
)
from pricing_demo.domain.runs import (
    Run,
    RunKind,
    RunScope,
    RunState,
    StepName,
    StepState,
    Subject,
    SubjectType,
)
from pricing_demo.infrastructure.fakes.artifacts import InMemoryArtifacts
from pricing_demo.infrastructure.fakes.city_datasets import fake_city_dataset
from pricing_demo.infrastructure.fakes.city_instances import InMemoryCityInstances
from pricing_demo.infrastructure.fakes.package_fingerprints import FAKE_FINGERPRINT
from pricing_demo.infrastructure.fakes.pricing_versions import FakePricingVersions
from pricing_demo.infrastructure.fakes.run_repository import InMemoryRunRepository
from pricing_demo.infrastructure.fakes.simulations import InMemorySimulations
from pricing_demo.infrastructure.fakes.solves import InMemorySolves
from tests.contract.test_simulations import link as simulation_link
from tests.contract.test_simulations import stored as stored_simulation
from tests.contract.test_solves import a_solve
from tests.contract.test_solves import artifact as solve_artifact
from tests.support.pricing_versions import ONE_SLOT_DAY
from tests.support.runs import T0, later, make_run, step

DATASET = fake_city_dataset("geneva-2026-11-26", T0)
PARAMETERS = parameters_from_defaults(FAKE_FINGERPRINT.defaults, DATASET.preset)
VERSION = "geneva-3km.v1"
GOALS = new_draft_goals(None)


def slot_of(version_id: str) -> str:
    """The one slot of a version stored with `ONE_SLOT_DAY`."""
    return f"{version_id}.0830"


@dataclass
class Env:
    pricing: PricingVersions
    runs: RunRepository
    instances: CityInstances
    artifacts: Artifacts
    solves: Solves
    simulations: Simulations
    engine: Engine | None = None

    def price(self, version_id: str, schemes: tuple[str, ...] = ("model_prices", "flat")) -> None:
        """Store a solve with a solution of the version's one slot and its simulations of
        `schemes` under one rule."""
        slot = slot_of(version_id)
        key = f"{version_id}-solve".ljust(64, "k")
        self.solves.store(solve_artifact(key), a_solve(), version_id, slot, T0)
        sims = [stored_simulation(f"{version_id}-{scheme}", scheme) for scheme in schemes]
        links = [
            simulation_link(version_id, f"{version_id}-{scheme}", scheme) for scheme in schemes
        ]
        self.simulations.store(sims, links)

    def draft(self, name: str | None = None) -> str:
        return self.pricing.create_draft(VERSION, name, GOALS, ONE_SLOT_DAY, None, T0).id

    def seal(self, version_id: str) -> None:
        if isinstance(self.pricing, FakePricingVersions):
            self.pricing.seal(version_id, T0)
            return
        from sqlalchemy import text

        assert self.engine is not None
        with self.engine.begin() as connection:
            connection.execute(
                text(
                    "UPDATE pricing_versions SET status = 'sealed', sealed_at = :at WHERE id = :id"
                ),
                {"at": T0, "id": version_id},
            )

    def run(
        self,
        run_id: str,
        version_id: str,
        state: RunState,
        at: int = 1,
        kind: RunKind = RunKind.PRICING,
        **fields: Any,
    ) -> None:
        """A run of the version; one that is not queued was claimed (it started)."""
        claimed = None if state is RunState.QUEUED else later(at)
        self.runs.add(
            make_run(
                run_id,
                kind=kind,
                subject_id=version_id,
                state=state,
                queued_at=later(at),
                **{"started_at": claimed, **fields},
            )
        )


def stored(env: "Env", version_id: str) -> PricingVersion:
    version = env.pricing.get(version_id)
    assert version is not None
    return version


@pytest.fixture(
    params=[
        pytest.param("fake", id="fake"),
        pytest.param("postgres", id="postgres", marks=pytest.mark.integration),
    ]
)
def env(request: pytest.FixtureRequest) -> Iterator[Env]:
    draft = InstanceVersion(VERSION, "geneva-3km", 1, None, "sealed", PARAMETERS, T0, T0)
    instance = CityInstance("geneva-3km", "Geneva 3 km", DATASET.id, 2, T0)
    if request.param == "fake":
        runs = InMemoryRunRepository()
        instances = InMemoryCityInstances()
        instances.create(instance, replace(draft, status="draft"), first_period(VERSION, DATASET))
        artifacts = InMemoryArtifacts()
        solves = InMemorySolves(artifacts)
        simulations = InMemorySimulations()
        yield Env(
            FakePricingVersions(
                runs, instances, solves=solves, simulations=simulations, artifacts=artifacts
            ),
            runs,
            instances,
            artifacts,
            solves,
            simulations,
        )
        return
    from pricing_demo.infrastructure.persistence.artifacts import PostgresArtifacts
    from pricing_demo.infrastructure.persistence.city_datasets import PostgresCityDatasets
    from pricing_demo.infrastructure.persistence.city_instances import PostgresCityInstances
    from pricing_demo.infrastructure.persistence.package_fingerprints import (
        PostgresPackageFingerprints,
    )
    from pricing_demo.infrastructure.persistence.pricing_versions import PostgresPricingVersions
    from pricing_demo.infrastructure.persistence.run_repository import PostgresRunRepository
    from pricing_demo.infrastructure.persistence.simulations import PostgresSimulations
    from pricing_demo.infrastructure.persistence.solves import PostgresSolves

    engine: Engine = request.getfixturevalue("migrated_database")
    PostgresCityDatasets(engine).add(DATASET)
    PostgresPackageFingerprints(engine).record(FAKE_FINGERPRINT, T0)
    stored = PostgresCityInstances(engine)
    stored.create(instance, replace(draft, status="draft"), first_period(VERSION, DATASET))
    yield Env(
        PostgresPricingVersions(engine),
        PostgresRunRepository(engine),
        stored,
        PostgresArtifacts(engine),
        PostgresSolves(engine),
        PostgresSimulations(engine),
        engine,
    )


def test_letters_follow_creation_and_are_never_reused(env: Env) -> None:
    first, second, third = env.draft(), env.draft("Cheaper"), env.draft()

    env.pricing.delete(second)

    assert [first, third] == ["geneva-3km.v1.A", "geneva-3km.v1.C"]
    assert env.draft() == "geneva-3km.v1.D"
    assert [item.version.letter for item in env.pricing.list_for(VERSION)] == ["A", "C", "D"]


def test_a_draft_is_stored_with_its_goals_name_and_slot(env: Env) -> None:
    env.pricing.create_draft(VERSION, None, GOALS, ONE_SLOT_DAY, None, T0)
    version = env.pricing.create_draft(VERSION, "Named", GOALS, ONE_SLOT_DAY, "geneva-3km.v1.A", T0)

    stored = env.pricing.get(version.id)

    assert stored == version
    assert (stored.name, stored.status, stored.based_on_id) == ("Named", "draft", "geneva-3km.v1.A")
    assert stored.goals == GOALS
    assert env.pricing.slot_ids(version.id) == [slot_of(version.id)]
    assert env.pricing.get("geneva-3km.v1.Z") is None
    assert env.pricing.get(env.draft().replace(".C", ".X")) is None


def test_the_first_default_name_is_version_and_the_letter(env: Env) -> None:
    assert stored(env, env.draft()).name == "Version A"


def test_a_draft_needs_an_instance_version(env: Env) -> None:
    with pytest.raises(InstanceVersionNotFound):
        env.pricing.create_draft("nope.v1", None, GOALS, ONE_SLOT_DAY, None, T0)


def test_a_copy_needs_its_source_on_the_same_instance_version(env: Env) -> None:
    source = env.draft()
    env.pricing.delete(source)

    for based_on in (source, "geneva-2km.v1.A"):
        with pytest.raises(UnknownBasedOn):
            env.pricing.create_draft(VERSION, None, GOALS, ONE_SLOT_DAY, based_on, T0)
    assert env.pricing.list_for(VERSION) == []


def test_letters_run_on_past_z(env: Env) -> None:
    for _ in range(27):
        last = env.draft()

    assert last == "geneva-3km.v1.AA"
    assert [item.version.letter for item in env.pricing.list_for(VERSION)][-2:] == ["Z", "AA"]
    assert env.pricing.letters_by_instance_version([VERSION])[VERSION][-2:] == ["Z", "AA"]


def test_a_change_leaves_the_other_goals_and_stores_values_as_sent(env: Env) -> None:
    version = env.draft()

    updated = env.pricing.update_draft(version, {"cost_bike_chf": -2, "max_displayed_options": 0})

    assert (updated.goals.cost_bike_chf, updated.goals.max_displayed_options) == (-2, 0)
    assert updated.goals.ridership_weight == GOALS.ridership_weight
    assert env.pricing.get(version) == updated


def test_a_sealed_version_does_not_change_and_an_unknown_one_is_not_found(env: Env) -> None:
    version = env.draft()
    env.seal(version)

    with pytest.raises(VersionSealed):
        env.pricing.update_draft(version, {"cost_bike_chf": 1})
    with pytest.raises(PricingVersionNotFound):
        env.pricing.update_draft("geneva-3km.v1.Q", {})


def test_the_previous_sealed_version_is_the_highest_letter_that_is_sealed(env: Env) -> None:
    first, second, third = env.draft(), env.draft(), env.draft()
    assert env.pricing.previous_sealed(VERSION) is None
    env.seal(first)
    env.seal(second)

    previous = env.pricing.previous_sealed(VERSION)

    assert previous is not None
    assert previous.id == second
    assert stored(env, third).status == "draft"


def test_the_state_is_derived_by_version_state(env: Env) -> None:
    draft, running, done, failed, queued = (env.draft() for _ in range(5))
    for version in (running, done, failed, queued):
        env.seal(version)
    env.run("r-old", done, RunState.FAILED, at=1)
    env.run("r-new", done, RunState.SUCCEEDED, at=2)
    env.price(done)
    env.run("r-failed", failed, RunState.SUCCEEDED, at=3)
    env.run("r-run", running, RunState.RUNNING, at=4)
    env.run("r-other", draft, RunState.QUEUED, at=5)
    env.run("r-queued", queued, RunState.QUEUED, at=6)

    states = {item.version.id: item.version_state for item in env.pricing.list_for(VERSION)}

    assert states == {
        draft: VersionState("draft", None, None, 0, 1),
        running: VersionState("running", None, 0, 0, 1),
        done: VersionState("result", None, None, 1, 1),
        # Its day run ended and no slot is priced: no solve was stored.
        failed: VersionState("failed", None, None, 0, 1),
        queued: VersionState("queued", 2, None, 0, 1),
    }
    assert {item.version.id: item.state for item in env.pricing.list_for(VERSION)}[done] == (
        "result"
    )
    for version, state in states.items():
        assert env.pricing.version_state(version) == state


def test_the_state_of_an_unknown_version_is_not_found(env: Env) -> None:
    with pytest.raises(PricingVersionNotFound):
        env.pricing.version_state("geneva-3km.v1.Q")


def test_a_sealed_version_whose_only_run_was_cancelled_unclaimed_is_cancelled(env: Env) -> None:
    version = env.draft()
    env.seal(version)
    env.run("r1", version, RunState.CANCELLED, started_at=None)

    assert env.pricing.version_state(version).state == "cancelled"


def test_the_pricing_runs_are_every_scope_in_queue_order_with_their_steps(env: Env) -> None:
    version = env.draft()
    env.seal(version)
    slot = slot_of(version)
    steps = plan_day_run([Slot(slot, "0830", 100, True)])
    env.run("r-day", version, RunState.FAILED, at=1, steps=steps)
    env.run("r-sim", version, RunState.SUCCEEDED, at=2, kind=RunKind.SIMULATION)
    env.run("r-slot", version, RunState.QUEUED, at=3, steps=steps, scope=RunScope.SLOT, slot=slot)

    found = env.pricing.pricing_runs(version)

    assert [(run.id, run.scope) for run in found] == [
        ("r-day", RunScope.DAY),
        ("r-slot", RunScope.SLOT),
    ]
    assert found[1].slot == slot
    assert [item.slot for item in found[0].steps] == [slot] * 4
    assert env.pricing.pricing_runs("geneva-3km.v1.Q") == []


def test_a_slot_is_priced_with_a_solution_and_both_schemes_under_one_rule(env: Env) -> None:
    priced, one_scheme, nothing = env.draft(), env.draft(), env.draft()
    env.price(priced)
    env.price(one_scheme, ("flat",))

    assert env.pricing.priced_slots(priced) == frozenset({slot_of(priced)})
    assert env.pricing.priced_slots(one_scheme) == frozenset()
    assert env.pricing.priced_slots(nothing) == frozenset()


def test_deleting_removes_the_version_its_slots_and_its_finished_runs(env: Env) -> None:
    version = env.draft()
    env.seal(version)
    env.run("r1", version, RunState.FAILED)
    env.run("r2", version, RunState.SUCCEEDED, at=2)

    env.pricing.delete(version)

    assert env.pricing.get(version) is None
    assert env.pricing.slot_ids(version) == []
    assert env.runs.get("r1") is None
    assert env.runs.get("r2") is None


@pytest.mark.parametrize("state", [RunState.QUEUED, RunState.RUNNING])
def test_a_version_with_an_active_run_is_not_deleted(env: Env, state: RunState) -> None:
    version = env.draft()
    env.seal(version)
    env.run("r1", version, state)

    with pytest.raises(RunActive) as refusal:
        env.pricing.delete(version)

    assert refusal.value.run_id == "r1"
    assert env.pricing.get(version) is not None


def test_deleting_an_unknown_version_is_not_found(env: Env) -> None:
    with pytest.raises(PricingVersionNotFound):
        env.pricing.delete("geneva-3km.v1.A")


def test_a_copy_of_a_deleted_version_loses_its_source(env: Env) -> None:
    source = env.draft()
    copy = env.pricing.create_draft(VERSION, None, GOALS, ONE_SLOT_DAY, source, T0)

    env.pricing.delete(source)

    assert stored(env, copy.id).based_on_id is None


def test_the_letters_of_each_instance_version(env: Env) -> None:
    env.draft()
    env.draft()

    assert env.pricing.letters_by_instance_version([VERSION, "other.v1"]) == {VERSION: ["A", "B"]}
    assert env.pricing.letters_by_instance_version([]) == {}


def pricing_run(version_id: str, run_id: str = "r-new", at: int = 3) -> Run:
    """The day run of the version's one slot, as `RunPricingVersion` queues it, its pricing
    model step given a key."""
    steps = plan_day_run([Slot(slot_of(version_id), "0830", 100, True)])
    return Run(
        id=run_id,
        kind=RunKind.PRICING,
        subject=Subject(SubjectType.PRICING_VERSION, version_id),
        state=RunState.QUEUED,
        queued_at=later(at),
        steps=tuple(
            replace(item, input_key="k1") if item.step is StepName.PRICING_MODEL else item
            for item in steps
        ),
        scope=RunScope.DAY,
    )


def test_a_version_without_a_run_has_no_latest_run(env: Env) -> None:
    assert env.pricing.latest_run(env.draft()) is None


def test_the_latest_run_is_the_last_queued_with_its_steps(env: Env) -> None:
    version = env.draft()
    env.seal(version)
    env.run("r-old", version, RunState.FAILED, at=1)
    env.pricing.queue_run(pricing_run(version), None, None)
    env.runs.update("r-new", lambda run: replace(run, state=RunState.SUCCEEDED))

    latest = env.pricing.latest_run(version)

    assert latest is not None
    assert (latest.id, latest.state) == ("r-new", RunState.SUCCEEDED)
    assert [(item.step, item.slot, item.state) for item in latest.steps] == [
        (StepName.ROUTES, slot_of(version), StepState.PENDING),
        (StepName.TRAVELLERS_AND_BIKES, slot_of(version), StepState.PENDING),
        (StepName.PRICING_MODEL, slot_of(version), StepState.PENDING),
        (StepName.TRAVELLER_SIMULATION, slot_of(version), StepState.PENDING),
    ]
    assert latest.scope is RunScope.DAY
    assert env.pricing.latest_run("geneva-3km.v1.Q") is None


def test_queueing_a_run_seals_the_draft_whose_goals_are_the_ones_checked(env: Env) -> None:
    version = env.draft()

    env.pricing.queue_run(pricing_run(version), T0, GOALS)

    sealed = stored(env, version)
    assert (sealed.status, sealed.sealed_at) == ("sealed", T0)
    assert sealed.goals == GOALS
    run = env.runs.get("r-new")
    assert run is not None
    assert run.state is RunState.QUEUED
    assert [item.input_key for item in run.steps] == [None, None, "k1", None]


def test_a_draft_changed_since_the_check_is_not_sealed_and_no_run_is_stored(env: Env) -> None:
    version = env.draft()
    env.pricing.update_draft(version, {"cost_bike_chf": 9.5})

    with pytest.raises(DraftChanged):
        env.pricing.queue_run(pricing_run(version), T0, GOALS)

    assert stored(env, version).status == "draft"
    assert env.runs.get("r-new") is None


def test_a_run_of_a_sealed_version_is_queued_without_sealing_again(env: Env) -> None:
    version = env.draft()
    env.seal(version)
    env.run("r-old", version, RunState.FAILED, at=1)

    env.pricing.queue_run(pricing_run(version), None, None)

    assert env.runs.get("r-new") is not None
    assert stored(env, version).status == "sealed"


@pytest.mark.parametrize("state", [RunState.QUEUED, RunState.RUNNING])
def test_a_second_active_run_is_refused_and_nothing_is_sealed_or_stored(
    env: Env, state: RunState
) -> None:
    version = env.draft()
    env.run("r-active", version, state, at=1)

    with pytest.raises(RunActive) as refusal:
        env.pricing.queue_run(pricing_run(version), T0, GOALS)

    assert refusal.value.run_id == "r-active"
    assert stored(env, version).status == "draft"
    assert env.runs.get("r-new") is None


def test_queueing_a_run_for_an_unknown_version_is_not_found(env: Env) -> None:
    with pytest.raises(PricingVersionNotFound):
        env.pricing.queue_run(pricing_run("geneva-3km.v1.Q"), T0, GOALS)


def test_the_state_derives_from_the_pricing_runs_only(env: Env) -> None:
    version = env.draft()
    env.seal(version)
    env.run("r-pricing", version, RunState.SUCCEEDED, at=1)
    env.price(version)
    env.run("r-sim", version, RunState.RUNNING, at=2, kind=RunKind.SIMULATION)

    assert [item.state for item in env.pricing.list_for(VERSION)] == ["result"]

    env.runs.update("r-sim", lambda run: replace(run, state=RunState.FAILED))
    env.run("r-sim-2", version, RunState.CANCELLED, at=3, kind=RunKind.SIMULATION)

    assert [item.state for item in env.pricing.list_for(VERSION)] == ["result"]


def test_the_latest_run_is_a_pricing_run_even_after_a_simulation_run(env: Env) -> None:
    version = env.draft()
    env.seal(version)
    env.run("r-pricing", version, RunState.SUCCEEDED, at=1)
    env.run("r-sim", version, RunState.SUCCEEDED, at=2, kind=RunKind.SIMULATION)

    latest = env.pricing.latest_run(version)

    assert latest is not None
    assert latest.id == "r-pricing"


def test_a_version_without_a_queued_or_running_run_has_no_active_run(env: Env) -> None:
    version = env.draft()
    env.seal(version)
    env.run("r1", version, RunState.SUCCEEDED, at=1)
    env.run("r2", version, RunState.FAILED, at=2, kind=RunKind.SIMULATION)

    assert env.pricing.active_run_id(version) is None
    assert env.pricing.active_run_id("geneva-3km.v1.Q") is None


@pytest.mark.parametrize("kind", [RunKind.PRICING, RunKind.SIMULATION])
@pytest.mark.parametrize("state", [RunState.QUEUED, RunState.RUNNING])
def test_the_active_run_of_any_kind_is_found(env: Env, kind: RunKind, state: RunState) -> None:
    version, other = env.draft(), env.draft()
    env.seal(version)
    env.seal(other)
    env.run("r-active", version, state, at=1, kind=kind)

    assert env.pricing.active_run_id(version) == "r-active"
    assert env.pricing.active_run_id(other) is None


def test_the_source_of_the_kept_values_is_stored_and_cleared_with_its_deletion(env: Env) -> None:
    source = env.draft()
    kept = env.pricing.create_draft(VERSION, None, GOALS, ONE_SLOT_DAY, None, T0, source)

    assert kept.kept_from_id == source
    assert stored(env, kept.id).kept_from_id == source
    assert stored(env, source).kept_from_id is None

    env.pricing.delete(source)

    assert stored(env, kept.id).kept_from_id is None


def test_a_draft_takes_a_new_name_and_keeps_its_goals(env: Env) -> None:
    version = env.draft()

    renamed = env.pricing.update_draft(version, {"cost_bike_chf": 0.7}, name="Cheaper")

    assert (renamed.name, renamed.goals.cost_bike_chf) == ("Cheaper", 0.7)
    assert env.pricing.update_draft(version, {}, name="Again").name == "Again"
    assert env.pricing.update_draft(version, {"cost_bike_chf": 0.8}).name == "Again"
    env.seal(version)
    with pytest.raises(VersionSealed):
        env.pricing.update_draft(version, {}, name="Late")


def _model_run(
    env: Env, run_id: str, version_id: str, seconds: float, at: int, state: StepState
) -> None:
    started = later(at)
    env.runs.add(
        make_run(
            run_id,
            kind=RunKind.PRICING,
            subject_id=version_id,
            state=RunState.SUCCEEDED,
            queued_at=started,
            steps=(
                step(
                    1,
                    StepName.PRICING_MODEL,
                    state,
                    started_at=started,
                    finished_at=later(at + seconds),
                ),
            ),
        )
    )


def test_the_last_pricing_model_duration_is_the_latest_done_step_of_the_same_radius(
    env: Env,
) -> None:
    version = env.draft()
    env.seal(version)
    other = InstanceVersion(
        "geneva-5km.v1", "geneva-5km", 1, None, "draft", replace(PARAMETERS, radius_m=5000), T0, T0
    )
    env.instances.create(
        CityInstance("geneva-5km", "Geneva 5 km", DATASET.id, 2, T0),
        other,
        first_period(other.id, DATASET),
    )
    far = env.pricing.create_draft(other.id, None, GOALS, ONE_SLOT_DAY, None, T0).id
    env.seal(far)
    radius = PARAMETERS.radius_m
    assert env.pricing.last_pricing_model_duration_s(DATASET.id, radius) is None

    _model_run(env, "r1", version, 120, 10, StepState.DONE)
    _model_run(env, "r2", version, 5, 200, StepState.KEPT)
    _model_run(env, "r3", far, 999, 300, StepState.DONE)

    assert env.pricing.last_pricing_model_duration_s(DATASET.id, radius) == 120
    assert env.pricing.last_pricing_model_duration_s(DATASET.id, 5000) == 999
    assert env.pricing.last_pricing_model_duration_s("other-dataset", radius) is None

    _model_run(env, "r4", version, 90, 400, StepState.DONE)

    assert env.pricing.last_pricing_model_duration_s(DATASET.id, radius) == 90


def test_a_draft_is_stored_with_its_day_and_its_slots_in_time_order(env: Env) -> None:
    day = DraftDay(
        None,
        "0600",
        "0800",
        60,
        (DraftSlot("0800", 300, True), DraftSlot("0600", 10, False), DraftSlot("0700", 100, False)),
    )

    version = env.pricing.create_draft(VERSION, None, GOALS, day, None, T0)

    assert (version.origin, version.day) == ("day", VersionDay(None, "0600", "0800", 60))
    assert stored(env, version.id) == version
    assert env.pricing.slots_of(version.id) == [
        Slot(f"{version.id}.0600", "0600", 10, False),
        Slot(f"{version.id}.0700", "0700", 100, False),
        Slot(f"{version.id}.0800", "0800", 300, True),
    ]
    assert env.pricing.slot_ids(version.id) == [
        f"{version.id}.0600",
        f"{version.id}.0700",
        f"{version.id}.0800",
    ]
    assert env.pricing.slot_ids("geneva-3km.v1.Q") == []


def test_deleting_a_version_removes_the_slot_steps_rows_of_its_slots(env: Env) -> None:
    version, other = env.draft(), env.draft()
    env.artifacts.add(
        Artifact(
            "key-routes",
            StepName.ROUTES,
            {},
            (),
            "artifacts/routes/key-routes",
            FAKE_FINGERPRINT.fingerprint,
            T0,
        )
    )
    for item in (version, other):
        env.artifacts.link_slot(slot_of(item), StepName.ROUTES, "key-routes")

    env.pricing.delete(version)

    assert env.artifacts.links_of_slot(slot_of(version)) == {}
    assert env.artifacts.links_of_slot(slot_of(other)) == {StepName.ROUTES: "key-routes"}


def test_the_integrated_fare_is_stored_set_and_cleared(env: Env) -> None:
    version = env.draft()
    assert stored(env, version).goals.pt_fare_intermodal_chf is None

    updated = env.pricing.update_draft(version, {"pt_fare_intermodal_chf": 3.4})

    assert updated.goals.pt_fare_intermodal_chf == 3.4
    assert updated.goals.pt_fare_chf == GOALS.pt_fare_chf
    assert env.pricing.get(version) == updated
    cleared = env.pricing.update_draft(version, {"pt_fare_intermodal_chf": None})
    assert cleared.goals.pt_fare_intermodal_chf is None
    created = env.pricing.create_draft(
        VERSION, None, replace(GOALS, pt_fare_intermodal_chf=2.5), ONE_SLOT_DAY, None, T0
    )
    assert stored(env, created.id).goals.pt_fare_intermodal_chf == 2.5


def test_a_draft_whose_integrated_fare_changed_since_the_check_is_not_sealed(env: Env) -> None:
    version = env.draft()
    env.pricing.update_draft(version, {"pt_fare_intermodal_chf": 3.4})

    with pytest.raises(DraftChanged):
        env.pricing.queue_run(pricing_run(version), T0, GOALS)

    assert stored(env, version).status == "draft"
    assert env.runs.get("r-new") is None
    env.pricing.queue_run(pricing_run(version), T0, replace(GOALS, pt_fare_intermodal_chf=3.4))
    assert stored(env, version).status == "sealed"
