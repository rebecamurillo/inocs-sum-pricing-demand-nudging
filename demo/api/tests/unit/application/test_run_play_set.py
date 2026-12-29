"""`RunPlaySet` on the in-memory adapters: it finds or builds the set's instance version, finds
each day by its exact name or creates it, queues the runs through the Lab's use cases, reads
them until they end (a scripted stand-in for the worker ends them on each wait) and runs the
unpriced slots of a day ended before the call again, in time order (CAP-5)."""

import threading
from collections.abc import Callable
from dataclasses import replace
from datetime import date, timedelta
from pathlib import Path
from typing import Any

import pytest
import yaml

from pricing_demo.application.errors import (
    NoCityDataYet,
    PackageDefaultsMissing,
    UnknownCityDataset,
)
from pricing_demo.application.use_cases.create_city_instance import CreateCityInstance
from pricing_demo.application.use_cases.create_instance_version import CreateInstanceVersion
from pricing_demo.application.use_cases.create_pricing_version import CreatePricingVersion
from pricing_demo.application.use_cases.list_service_dates import ListServiceDates
from pricing_demo.application.use_cases.run_play_set import RunPlaySet
from pricing_demo.application.use_cases.update_instance_version import UpdateInstanceVersion
from pricing_demo.application.use_cases.update_pricing_version import UpdatePricingVersion
from pricing_demo.domain.build_plan import graph_manifest_sha256
from pricing_demo.domain.city_instances import (
    CityInstance,
    InstanceParameters,
    InstanceVersion,
    first_period,
    instance_slug,
    parameters_from_defaults,
)
from pricing_demo.domain.failure_codes import PREVIOUS_SLOT_MISSING, SOLVER_NO_SOLUTION
from pricing_demo.domain.play_data import (
    FailedSlot,
    NoTuesdayOffered,
    PlayBuildFailed,
    PlayDataReport,
    day_inputs_hash,
    play_data_exit_code,
    play_version_name,
)
from pricing_demo.domain.play_sets import PlaySetNotFound, days_of
from pricing_demo.domain.pricing_versions import CHAINED, DraftDay, DraftSlot, new_draft_goals
from pricing_demo.domain.runs import (
    Run,
    RunFailure,
    RunKind,
    RunScope,
    RunState,
    StepName,
    StepState,
)
from pricing_demo.domain.system_status import ComponentName, ComponentStatus
from pricing_demo.domain.traveller_simulation import BalancedScore
from pricing_demo.infrastructure.fakes.city_datasets import fake_city_dataset
from pricing_demo.infrastructure.fakes.graph_fingerprints import FAKE_GRAPH_MANIFEST
from pricing_demo.infrastructure.fakes.package_fingerprints import (
    FAKE_FINGERPRINT,
    InMemoryPackageFingerprints,
)
from pricing_demo.infrastructure.fakes.play_sets import InMemoryPlaySets
from tests.support.builds import MemoryBuilds
from tests.support.pricing_versions import _a_solution, _solve_artifact
from tests.support.runs import T0, later
from tests.support.simulations import simulate_under

SETS = Path(__file__).resolve().parents[4] / "play" / "sets"
DATASET = "geneva-2026-11-26"
OLDER = "geneva-2026-11-01"
# The first Tuesday among the fake data set's dates offered (the window starts 2024-12-15).
FIRST_TUESDAY = date(2024, 12, 17)

Document = dict[str, Any]
# The failure code of a slot (`HHMM`) of a run, or None when it is priced.
Verdict = Callable[[Run, str], str | None]


def fixture_document() -> Document:
    document = yaml.safe_load((SETS / "fixture.yaml").read_text(encoding="utf-8"))
    assert isinstance(document, dict)
    return document


def all_priced(run: Run, time: str) -> str | None:
    return None


class Worker:
    """Ends every queued run at each wait, as the worker would: a build succeeds unless
    `build_failure` is set; a pricing run prices each of its slots unless `verdict` names a
    failure code, and in a chained version a slot whose previous slot is unpriced fails
    `previous_slot_missing`."""

    def __init__(self, rig: "Rig") -> None:
        self.rig = rig
        self.verdict: Verdict = all_priced
        self.build_failure: str | None = None
        self.on_wait: Callable[[], None] | None = None
        self.calls = 0
        # The order in which the worker ended the runs: (scope, slot time or None).
        self.ended: list[tuple[RunScope | None, str | None]] = []

    def wait(self, seconds: float, wake: threading.Event) -> bool:
        assert seconds == 5.0
        self.calls += 1
        self.rig.builds.clock.advance(timedelta(seconds=seconds))
        if self.on_wait is not None:
            self.on_wait()
        for run in self.rig.builds.runs.list_by_states([RunState.QUEUED]):
            self.end(run)
        return False

    def end(self, run: Run) -> None:
        memory = self.rig.builds
        now = memory.clock.now()
        claimed = replace(run, started_at=now, finished_at=now, worker_id="w-1")
        if run.kind is RunKind.BUILD:
            if self.build_failure is None:
                ended = replace(claimed, state=RunState.SUCCEEDED)
            else:
                ended = replace(
                    claimed,
                    state=RunState.FAILED,
                    failure=RunFailure("routes", self.build_failure, "The build failed."),
                )
            memory.runs.save(ended)
            self.ended.append((None, None))
            return
        version = memory.pricing.get(run.subject.id)
        assert version is not None
        slot_ids = list(memory.pricing.slot_ids(version.id))
        steps = list(claimed.steps)
        failed = False
        for slot_id in dict.fromkeys(item.slot for item in steps if item.slot is not None):
            assert slot_id is not None
            time = slot_id.rsplit(".", 1)[-1]
            position = slot_ids.index(slot_id)
            previous_unpriced = (
                version.stock_rule == CHAINED
                and position > 0
                and slot_ids[position - 1] not in memory.pricing.priced_slots(version.id)
            )
            code = PREVIOUS_SLOT_MISSING if previous_unpriced else self.verdict(run, time)
            for index, item in enumerate(steps):
                if item.slot != slot_id:
                    continue
                if code is None:
                    steps[index] = replace(item, state=StepState.DONE)
                elif item.step is StepName.PRICING_MODEL:
                    steps[index] = replace(item, state=StepState.FAILED, failure_code=code)
                elif item.step is StepName.TRAVELLER_SIMULATION:
                    steps[index] = replace(item, state=StepState.CANCELLED)
                else:
                    steps[index] = replace(item, state=StepState.DONE)
            if code is None:
                memory.solves.store(
                    _solve_artifact(f"solve-{slot_id}-{run.id}"),
                    _a_solution(),
                    version.id,
                    slot_id,
                    now,
                )
                simulate_under(memory.simulations, version.id, slot_id, BalancedScore())
            else:
                failed = True
        memory.runs.save(
            replace(
                claimed,
                state=RunState.FAILED if failed else RunState.SUCCEEDED,
                steps=tuple(steps),
                graph_manifest_sha256=graph_manifest_sha256(memory.sources.manifest or {}),
            )
        )
        self.ended.append((run.scope, None if run.slot is None else run.slot.rsplit(".", 1)[-1]))


class Rig:
    def __init__(self, *, fingerprint: bool = True, dataset: bool = True) -> None:
        self.builds = MemoryBuilds()
        memory = self.builds
        if dataset:
            memory.datasets.add(fake_city_dataset(DATASET, T0))
        # The trip planner's manifest: the fake one, of the data set's timetable, frozen feed.
        memory.sources.manifest = dict(FAKE_GRAPH_MANIFEST)
        memory.reports.write(ComponentStatus.ready(ComponentName.TRIP_PLANNER), "w-1", T0)
        self.fingerprints = InMemoryPackageFingerprints()
        if fingerprint:
            self.fingerprints.record(FAKE_FINGERPRINT, T0)
        self.documents: dict[str, Document] = {"fixture": fixture_document()}
        self.worker = Worker(self)
        dates = ListServiceDates(memory.instances, memory.datasets, memory.sources, memory.status)
        self.use_case = RunPlaySet(
            InMemoryPlaySets(self.documents),
            memory.datasets,
            memory.instances,
            memory.builds,
            memory.pricing,
            memory.runs,
            self.fingerprints,
            CreateCityInstance(
                memory.instances,
                memory.datasets,
                self.fingerprints,
                memory.clock,
                memory.planning,
                memory.built,
            ),
            CreateInstanceVersion(
                memory.instances,
                memory.datasets,
                memory.clock,
                memory.planning,
                memory.built,
                self.fingerprints,
                memory.pair_constants,
            ),
            UpdateInstanceVersion(
                memory.instances,
                memory.datasets,
                memory.planning,
                memory.built,
                self.fingerprints,
                memory.pair_constants,
            ),
            memory.build,
            dates,
            CreatePricingVersion(
                memory.instances,
                memory.builds,
                memory.pricing,
                memory.clock,
                memory.datasets,
                memory.pair_constants,
                dates,
            ),
            UpdatePricingVersion(memory.instances, memory.pricing, memory.pair_constants, dates),
            memory.run_pricing,
            memory.run_pricing_slot,
            self.worker,
        )

    def run(self, set_id: str = "fixture") -> PlayDataReport:
        return self.use_case.execute(set_id)

    def change(self, edit: Callable[[Document], object]) -> None:
        edit(self.documents["fixture"])

    def expected(self, dataset_id: str = DATASET, **named: float) -> InstanceParameters:
        dataset = self.builds.datasets.get(dataset_id)
        assert dataset is not None
        defaults = parameters_from_defaults(FAKE_FINGERPRINT.defaults, dataset.preset)
        changes = {"radius_m": 1000, "min_od_distance_m": 501, "seed": 42, **named}
        return defaults.replacing(changes)

    def add_instance(
        self,
        name: str,
        dataset_id: str,
        versions: list[tuple[InstanceParameters, RunState | None]],
    ) -> list[str]:
        """An instance with its versions in order, each given a build that ends in the state
        named (which seals it), or left a draft (None, the last one only)."""
        memory = self.builds
        dataset = memory.datasets.get(dataset_id)
        assert dataset is not None
        slug = instance_slug(name)
        ids: list[str] = []
        for parameters, state in versions:
            if not ids:
                first = InstanceVersion(f"{slug}.v1", slug, 1, None, "draft", parameters, T0)
                memory.instances.create(
                    CityInstance(slug, name, dataset_id, 2, later(len(memory.instances.menu()))),
                    first,
                    first_period(first.id, dataset),
                )
                ids.append(first.id)
            else:
                ids.append(
                    memory.instances.create_draft(
                        slug, ids[-1], parameters, T0, lambda v: first_period(v, dataset)
                    ).id
                )
            if state is not None:
                self.build(ids[-1], state)
        return ids

    def build(self, version_id: str, state: RunState) -> Run:
        run = self.builds.build.execute(version_id)
        if state is not RunState.QUEUED:
            self.builds.runs.save(replace(run, state=state, started_at=T0, finished_at=T0))
        return run

    def build_runs(self) -> list[Run]:
        return [
            run
            for run in self.builds.runs.list_by_states(list(RunState))
            if run.kind is RunKind.BUILD
        ]

    def pricing_runs(self, version_id: str) -> list[Run]:
        return list(self.builds.pricing.pricing_runs(version_id))

    def version_names(self) -> list[str]:
        return [
            summary.version.name
            for entry in self.builds.instances.menu()
            for version in entry.versions
            for summary in self.builds.pricing.list_for(version.id)
        ]


@pytest.fixture
def rig() -> Rig:
    return Rig()


def fail_at(day_id: str, time: str, code: str = SOLVER_NO_SOLUTION) -> Callable[[Rig], Verdict]:
    def verdict_for(rig: Rig) -> Verdict:
        def verdict(run: Run, slot_time: str) -> str | None:
            version = rig.builds.pricing.get(run.subject.id)
            assert version is not None
            if version.name.split("/")[2] == day_id and slot_time == time:
                return code
            return None

        return verdict

    return verdict_for


CELL_0 = "d1-0_d2-0p5_d3-yes_d4-3"


def test_a_set_on_an_empty_lab_creates_builds_and_runs_every_day(rig: Rig) -> None:
    report = rig.run()

    (instance,) = rig.builds.instances.menu()
    assert (instance.instance.id, instance.instance.name) == ("play-fixture", "play-fixture")
    assert instance.instance.dataset_id == DATASET
    (version,) = instance.versions
    assert version.parameters == rig.expected()
    assert [run.state for run in rig.build_runs()] == [RunState.SUCCEEDED]
    assert (report.set_id, report.dataset_id) == ("fixture", DATASET)
    assert (report.instance_version_id, report.date) == (version.id, FIRST_TUESDAY)
    play_set = InMemoryPlaySets(rig.documents).load("fixture")
    assert [item.day_id for item in report.days] == [day.id for day in days_of(play_set)]
    for day, item in zip(days_of(play_set), report.days, strict=True):
        stored = rig.builds.pricing.get(item.version_id)
        assert stored is not None
        assert stored.name == f"play/fixture/{day.id}/{item.inputs_hash}" == item.version_name
        assert {name: stored.goals.as_dict()[name] for name in day.goals} == dict(day.goals)
        assert (stored.stock_rule, stored.stock_scale) == (day.stock_rule, day.stock_scale)
        assert stored.day is not None
        assert stored.day.date == FIRST_TUESDAY
        slots = rig.builds.pricing.slots_of(item.version_id)
        assert [(slot.time, slot.level) for slot in slots] == [("0800", 140), ("0900", 120)]
        (run,) = rig.pricing_runs(item.version_id)
        assert (run.scope, run.state, item.run_id) == (RunScope.DAY, RunState.SUCCEEDED, run.id)
        assert (item.state, item.failed_slots) == ("succeeded", ())
    assert play_data_exit_code(report) == 0


def test_a_built_matching_version_is_reused_before_any_other(rig: Rig) -> None:
    first, _, _, _ = rig.add_instance(
        "play-fixture",
        DATASET,
        [
            (rig.expected(), RunState.SUCCEEDED),
            (rig.expected(seed=7), RunState.SUCCEEDED),
            (rig.expected(), RunState.SUCCEEDED),
            (rig.expected(), None),
        ],
    )

    report = rig.run()

    assert report.instance_version_id == first
    assert len(rig.build_runs()) == 3


def test_a_matching_version_whose_build_is_queued_is_waited_for(rig: Rig) -> None:
    (version,) = rig.add_instance("play-fixture", DATASET, [(rig.expected(), RunState.QUEUED)])
    (queued,) = rig.build_runs()

    report = rig.run()

    assert report.instance_version_id == version
    assert [run.id for run in rig.build_runs()] == [queued.id]
    assert rig.build_runs()[0].state is RunState.SUCCEEDED


def test_a_matching_draft_is_built(rig: Rig) -> None:
    (version,) = rig.add_instance("play-fixture", DATASET, [(rig.expected(), None)])

    report = rig.run()

    assert report.instance_version_id == version
    assert [run.subject.id for run in rig.build_runs()] == [version]


def test_a_failed_build_of_a_match_is_resumed(rig: Rig) -> None:
    (version,) = rig.add_instance("play-fixture", DATASET, [(rig.expected(), RunState.FAILED)])

    report = rig.run()

    assert report.instance_version_id == version
    assert [run.state for run in rig.build_runs()] == [RunState.FAILED, RunState.SUCCEEDED]


def test_an_instance_of_the_name_on_the_data_set_gets_a_new_draft(rig: Rig) -> None:
    (sealed,) = rig.add_instance(
        "play-fixture", DATASET, [(rig.expected(seed=7), RunState.SUCCEEDED)]
    )

    report = rig.run()

    assert report.instance_version_id == "play-fixture.v2"
    version = rig.builds.instances.get_version("play-fixture.v2")
    assert version is not None
    assert (version.based_on_id, version.parameters) == (sealed, rig.expected())


def test_an_existing_draft_of_the_instance_is_updated_instead(rig: Rig) -> None:
    _, draft = rig.add_instance(
        "play-fixture",
        DATASET,
        [(rig.expected(seed=7), RunState.SUCCEEDED), (rig.expected(seed=8), None)],
    )

    report = rig.run()

    assert report.instance_version_id == draft
    version = rig.builds.instances.get_version(draft)
    assert version is not None
    assert version.parameters == rig.expected()


def test_a_name_taken_on_another_data_set_gives_an_instance_named_with_the_data_set(
    rig: Rig,
) -> None:
    rig.builds.datasets.add(fake_city_dataset(OLDER, T0 - timedelta(days=30)))
    rig.add_instance("play-fixture", OLDER, [(rig.expected(OLDER), RunState.SUCCEEDED)])

    report = rig.run()

    # The same parameters on an older data set are never reused.
    assert report.instance_version_id == f"play-fixture-{DATASET}.v1"
    instance = rig.builds.instances.get_instance(f"play-fixture-{DATASET}")
    assert instance is not None
    assert (instance.name, instance.dataset_id) == (f"play-fixture {DATASET}", DATASET)


def test_a_failed_build_stops_the_command_before_any_day(rig: Rig) -> None:
    rig.worker.build_failure = "trip_planner_unreachable"

    with pytest.raises(PlayBuildFailed) as caught:
        rig.run()

    (build,) = rig.build_runs()
    assert (caught.value.version_id, caught.value.run_id) == ("play-fixture.v1", build.id)
    assert caught.value.failure_code == "trip_planner_unreachable"
    assert rig.version_names() == []


def test_latest_is_resolved_once_at_the_start(rig: Rig) -> None:
    rig.builds.datasets.add(fake_city_dataset(OLDER, T0 - timedelta(days=30)))
    added: list[str] = []

    def add_a_newer_data_set() -> None:
        if not added:
            added.append("geneva-2026-12-01")
            rig.builds.datasets.add(fake_city_dataset(added[0], T0 + timedelta(days=5)))

    rig.worker.on_wait = add_a_newer_data_set

    report = rig.run()

    assert added
    assert report.dataset_id == DATASET
    instance = rig.builds.instances.get_instance("play-fixture")
    assert instance is not None
    assert instance.dataset_id == DATASET


def test_a_named_data_set_is_used_as_written() -> None:
    rig = Rig()
    rig.builds.datasets.add(fake_city_dataset(OLDER, T0 - timedelta(days=30)))
    rig.change(lambda document: document["instance"].update(dataset=OLDER))

    report = rig.run()

    assert report.dataset_id == OLDER


def test_the_refusals_before_any_day() -> None:
    with pytest.raises(NoCityDataYet):
        Rig(dataset=False).run()
    with pytest.raises(PackageDefaultsMissing):
        Rig(fingerprint=False).run()
    unknown = Rig()
    unknown.change(lambda document: document["instance"].update(dataset="nowhere"))
    with pytest.raises(UnknownCityDataset):
        unknown.run()
    with pytest.raises(PlaySetNotFound):
        Rig().run("absent")


def test_no_tuesday_offered_is_refused(rig: Rig) -> None:
    dataset = rig.builds.datasets.get(DATASET)
    assert dataset is not None
    rig.builds.datasets.clear()
    rig.builds.datasets.add(replace(dataset, service_dates=(date(2025, 3, 13), date(2025, 3, 14))))

    with pytest.raises(NoTuesdayOffered):
        rig.run()

    assert rig.version_names() == []


def test_an_iso_date_is_used_as_written(rig: Rig) -> None:
    rig.change(lambda document: document["day"].update(date="2025-03-12"))

    report = rig.run()

    assert report.date == date(2025, 3, 12)


def test_a_failed_slot_is_reported_and_not_retried_in_the_same_call(rig: Rig) -> None:
    rig.worker.verdict = fail_at(CELL_0, "0900")(rig)

    report = rig.run()

    failed = next(item for item in report.days if item.day_id == CELL_0)
    assert failed.failed_slots == (FailedSlot("0900", "pricing_model", SOLVER_NO_SOLUTION),)
    assert failed.state == "failed"
    assert [item.state for item in report.days if item.day_id != CELL_0] == ["succeeded"] * 2
    assert len(rig.pricing_runs(failed.version_id)) == 1
    assert play_data_exit_code(report) == 3


def test_a_second_call_reuses_finished_days_and_runs_the_failed_slot_again(rig: Rig) -> None:
    rig.worker.verdict = fail_at(CELL_0, "0900")(rig)
    first = rig.run()
    rig.worker.verdict = all_priced
    names = rig.version_names()

    second = rig.run()

    assert rig.version_names() == names
    assert [item.version_id for item in second.days] == [item.version_id for item in first.days]
    failed = next(item for item in second.days if item.day_id == CELL_0)
    _, slot_run = rig.pricing_runs(failed.version_id)
    assert (slot_run.scope, slot_run.slot) == (RunScope.SLOT, f"{failed.version_id}.0900")
    assert failed.run_id == slot_run.id
    for item in second.days:
        if item.day_id != CELL_0:
            assert len(rig.pricing_runs(item.version_id)) == 1
    assert play_data_exit_code(second) == 0


def test_the_rerun_of_a_chained_day_runs_its_slots_in_order(rig: Rig) -> None:
    rig.worker.verdict = fail_at(CELL_0, "0800")(rig)
    first = rig.run()
    failed = next(item for item in first.days if item.day_id == CELL_0)
    assert failed.failed_slots == (
        FailedSlot("0800", "pricing_model", SOLVER_NO_SOLUTION),
        FailedSlot("0900", "pricing_model", PREVIOUS_SLOT_MISSING),
    )
    rig.worker.verdict = all_priced
    rig.worker.ended.clear()

    second = rig.run()

    assert rig.worker.ended == [(RunScope.SLOT, "0800"), (RunScope.SLOT, "0900")]
    assert [item.state for item in second.days] == ["succeeded"] * 3


def test_the_rerun_stops_at_the_first_slot_that_fails_again(rig: Rig) -> None:
    rig.worker.verdict = fail_at(CELL_0, "0800")(rig)
    rig.run()
    rig.worker.ended.clear()

    second = rig.run()

    assert rig.worker.ended == [(RunScope.SLOT, "0800")]
    failed = next(item for item in second.days if item.day_id == CELL_0)
    assert [item.slot for item in failed.failed_slots] == ["0800", "0900"]
    assert play_data_exit_code(second) == 3


def test_a_refused_rerun_is_reported_on_its_day_and_the_set_is_still_reported(rig: Rig) -> None:
    rig.worker.verdict = fail_at(CELL_0, "0900")(rig)
    first = rig.run()
    rig.worker.verdict = all_priced
    # The trip planner's graph was rebuilt since the day run: `RunPricingSlot` refuses.
    rig.builds.sources.manifest = {**FAKE_GRAPH_MANIFEST, "built_at": "later"}
    rig.worker.ended.clear()

    second = rig.run()

    assert rig.worker.ended == []
    failed = next(item for item in second.days if item.day_id == CELL_0)
    assert failed.version_id == next(i for i in first.days if i.day_id == CELL_0).version_id
    assert failed.failed_slots == (FailedSlot("0900", "pricing_model", SOLVER_NO_SOLUTION),)
    assert failed.refusal is not None
    assert "graph" in failed.refusal
    assert "refusal" not in failed.as_json()
    assert [item.refusal for item in second.days if item.day_id != CELL_0] == [None, None]
    assert [item.state for item in second.days if item.day_id != CELL_0] == ["succeeded"] * 2
    assert play_data_exit_code(second) == 3


def test_a_changed_set_creates_new_versions_and_keeps_the_old_ones(rig: Rig) -> None:
    first = rig.run()
    old = {item.version_id: rig.builds.pricing.get(item.version_id) for item in first.days}

    def change(document: Document) -> None:
        document["fixed_goals"]["pt_fare_chf"] = 2.5

    rig.change(change)
    second = rig.run()

    assert first.instance_version_id == second.instance_version_id
    assert {item.version_id for item in first.days}.isdisjoint(
        item.version_id for item in second.days
    )
    assert all(a.inputs_hash != b.inputs_hash for a, b in zip(first.days, second.days, strict=True))
    for version_id, before in old.items():
        assert rig.builds.pricing.get(version_id) == before
    assert len(rig.version_names()) == 6


def test_a_changed_radius_builds_another_instance_version(rig: Rig) -> None:
    first = rig.run()
    rig.change(lambda document: document["instance"].update(radius_m=1500))

    second = rig.run()

    assert second.instance_version_id != first.instance_version_id
    assert len(rig.build_runs()) == 2
    assert all(a.inputs_hash != b.inputs_hash for a, b in zip(first.days, second.days, strict=True))


def test_a_found_draft_without_a_run_is_given_its_goals_and_run(rig: Rig) -> None:
    (version,) = rig.add_instance("play-fixture", DATASET, [(rig.expected(), RunState.SUCCEEDED)])
    play_set = InMemoryPlaySets(rig.documents).load("fixture")
    day = days_of(play_set)[0]
    name = play_version_name(
        "fixture", day.id, day_inputs_hash(day, play_set.day, FIRST_TUESDAY, version)
    )
    # What an earlier call left when it stopped between creating the day and running it.
    draft = rig.builds.pricing.create_draft(
        version,
        name,
        new_draft_goals(None),
        DraftDay(
            FIRST_TUESDAY,
            "0800",
            "0900",
            60,
            (DraftSlot("0800", 140, False), DraftSlot("0900", 120, True)),
        ),
        None,
        T0,
        stock_rule=day.stock_rule,
    )

    report = rig.run()

    assert report.days[0].version_id == draft.id
    stored = rig.builds.pricing.get(draft.id)
    assert stored is not None
    assert stored.status == "sealed"
    assert {key: stored.goals.as_dict()[key] for key in day.goals} == dict(day.goals)
    assert report.days[0].state == "succeeded"
    assert len(rig.version_names()) == 3


def test_a_found_version_with_an_active_run_is_only_waited_for(rig: Rig) -> None:
    rig.worker.verdict = fail_at(CELL_0, "0900")(rig)
    first = rig.run()
    failed = next(item for item in first.days if item.day_id == CELL_0)
    rig.worker.verdict = all_priced
    queued = rig.builds.run_pricing_slot.execute(failed.version_id, "0900")

    second = rig.run()

    assert [run.id for run in rig.pricing_runs(failed.version_id)][1:] == [queued.id]
    assert play_data_exit_code(second) == 0
