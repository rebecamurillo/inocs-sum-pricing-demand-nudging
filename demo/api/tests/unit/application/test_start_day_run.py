"""`StartDayRun`: at a run's first claim, the trip planner's graph hash and, for a day run, the
check that its date is served, written in one update (story h2-3, criterion 5)."""

from collections.abc import Callable
from dataclasses import replace
from datetime import date
from typing import Any

import pytest

from pricing_demo.application.use_cases.start_day_run import StartDayRun
from pricing_demo.domain.build_plan import graph_manifest_sha256
from pricing_demo.domain.day_runs import DATE_NOT_SERVED, RUN_CANCELLED, plan_day_run
from pricing_demo.domain.pricing_versions import DraftDay, DraftSlot, new_draft_goals
from pricing_demo.domain.runs import Run, RunKind, RunScope, RunState, StepState
from pricing_demo.infrastructure.fakes.graph_fingerprints import FAKE_GRAPH_MANIFEST
from pricing_demo.infrastructure.fakes.run_repository import InMemoryRunRepository
from tests.support.builds import SLUG, MemoryBuilds
from tests.support.runs import T0, later, make_run

SERVED = date(2025, 3, 10)
# After the fake manifest's service window (2024-12-15 to 2025-12-13).
NOT_SERVED = date(2026, 3, 10)
SHA = graph_manifest_sha256(FAKE_GRAPH_MANIFEST)


class RecordingRuns(InMemoryRunRepository):
    """Records each `update`'s change; `meanwhile` runs once before the next update applies,
    as a write that lands between the claim and it."""

    def __init__(self) -> None:
        super().__init__()
        self.changes: list[Callable[[Run], Run]] = []
        self.meanwhile: Callable[[], None] | None = None

    def update(self, run_id: str, change: Callable[[Run], Run]) -> Run:
        if self.meanwhile is not None:
            hook, self.meanwhile = self.meanwhile, None
            hook()
        self.changes.append(change)
        return super().update(run_id, change)


class Rig:
    def __init__(self) -> None:
        self.builds = MemoryBuilds()
        self.builds.add_draft()
        self.builds.sources.manifest = dict(FAKE_GRAPH_MANIFEST)
        self.runs = RecordingRuns()
        self.start = StartDayRun(
            self.runs,
            self.builds.sources,
            self.builds.pricing,
            self.builds.instances,
            self.builds.datasets,
            self.builds.clock,
        )

    def version(self, day: date) -> str:
        slots = (DraftSlot("0800", 100, False), DraftSlot("0900", 100, True))
        draft_day = DraftDay(day, "0800", "0900", 60, slots)
        return self.builds.pricing.create_draft(
            f"{SLUG}.v1", None, new_draft_goals(None), draft_day, None, T0
        ).id

    def claimed(
        self,
        day: date = SERVED,
        *,
        kind: RunKind = RunKind.PRICING,
        scope: RunScope = RunScope.DAY,
        **fields: Any,
    ) -> Run:
        """A run of a version on `day`, claimed by a worker."""
        version_id = self.version(day)
        steps = plan_day_run(self.builds.pricing.slots_of(version_id))
        run = make_run("r1", kind=kind, subject_id=version_id, steps=steps, scope=scope, **fields)
        self.runs.add(run)
        claimed = self.runs.claim_next("w-1", later(1))
        assert claimed is not None
        return claimed

    def stored(self) -> Run:
        run = self.runs.get("r1")
        assert run is not None
        return run


@pytest.fixture
def rig() -> Rig:
    return Rig()


def test_a_day_run_whose_date_is_served_records_the_hash_in_one_update(rig: Rig) -> None:
    claimed = rig.claimed(SERVED)

    started = rig.start.execute(claimed)

    assert len(rig.runs.changes) == 1
    applied = rig.runs.changes[0](claimed)
    for run in (applied, started, rig.stored()):
        assert run.graph_manifest_sha256 == SHA
        assert run.state is RunState.RUNNING
        assert all(item.state is StepState.PENDING for item in run.steps)


def test_a_day_run_whose_date_is_not_served_fails_before_any_slot_in_one_update(
    rig: Rig,
) -> None:
    claimed = rig.claimed(NOT_SERVED)

    started = rig.start.execute(claimed)

    assert len(rig.runs.changes) == 1
    applied = rig.runs.changes[0](claimed)
    for run in (applied, started):
        assert run.graph_manifest_sha256 == SHA
        assert run.state is RunState.FAILED
        assert run.failure is not None
        assert (run.failure.step, run.failure.code, run.failure.reason) == (
            "routes",
            DATE_NOT_SERVED,
            "The trip planner could not serve 2026-03-10 when the run started.",
        )
        assert all(item.state is StepState.CANCELLED for item in run.steps)


def test_a_manifest_without_a_service_window_fails_the_day_run(rig: Rig) -> None:
    manifest = {k: v for k, v in FAKE_GRAPH_MANIFEST.items() if k != "build_config"}
    rig.builds.sources.manifest = manifest
    claimed = rig.claimed(SERVED)

    started = rig.start.execute(claimed)

    assert started.state is RunState.FAILED
    assert started.failure is not None
    assert started.failure.code == DATE_NOT_SERVED
    assert started.graph_manifest_sha256 == graph_manifest_sha256(manifest)


def test_a_data_set_without_service_dates_fails_the_day_run(rig: Rig) -> None:
    dataset = rig.builds.datasets.list()[0]
    rig.builds.datasets.clear()
    rig.builds.datasets.add(replace(dataset, service_dates=None))
    claimed = rig.claimed(SERVED)

    started = rig.start.execute(claimed)

    assert started.state is RunState.FAILED
    assert started.failure is not None
    assert started.failure.code == DATE_NOT_SERVED


def test_a_day_run_at_its_first_claim_with_no_manifest_fails_date_not_served(rig: Rig) -> None:
    rig.builds.sources.manifest = None
    claimed = rig.claimed(SERVED)

    started = rig.start.execute(claimed)

    assert started.state is RunState.FAILED
    assert started.failure is not None
    assert started.failure.code == DATE_NOT_SERVED
    assert started.graph_manifest_sha256 is None
    assert all(item.state is StepState.CANCELLED for item in started.steps)


def test_a_day_run_claimed_again_keeps_its_hash_and_checks_nothing(rig: Rig) -> None:
    # Its first claim recorded the hash; the manifest is gone since, the date no longer served.
    claimed = rig.claimed(NOT_SERVED, graph_manifest_sha256="a" * 64, attempt=2)
    rig.builds.sources.manifest = None

    started = rig.start.execute(claimed)

    assert started == claimed
    assert rig.runs.changes == []
    assert rig.stored() == claimed


def test_a_slot_re_run_with_no_manifest_records_nothing_and_fails_nothing(rig: Rig) -> None:
    claimed = rig.claimed(NOT_SERVED, scope=RunScope.SLOT, graph_manifest_sha256="a" * 64)
    rig.builds.sources.manifest = None

    started = rig.start.execute(claimed)

    assert started == claimed
    assert started.graph_manifest_sha256 == "a" * 64
    assert rig.runs.changes == []


def test_a_slot_re_run_without_a_hash_records_the_manifests_and_checks_no_date(rig: Rig) -> None:
    claimed = rig.claimed(NOT_SERVED, scope=RunScope.SLOT)

    started = rig.start.execute(claimed)

    assert started.state is RunState.RUNNING
    assert started.graph_manifest_sha256 == SHA


def test_a_simulation_run_records_the_hash_and_checks_no_date(rig: Rig) -> None:
    claimed = rig.claimed(NOT_SERVED, kind=RunKind.SIMULATION)

    started = rig.start.execute(claimed)

    assert started.state is RunState.RUNNING
    assert started.graph_manifest_sha256 == SHA


def test_a_simulation_run_with_no_manifest_records_nothing_and_goes_on(rig: Rig) -> None:
    rig.builds.sources.manifest = None
    claimed = rig.claimed(NOT_SERVED, kind=RunKind.SIMULATION)

    started = rig.start.execute(claimed)

    assert started == claimed
    assert rig.runs.changes == []


def test_a_build_is_not_started_as_a_day_run(rig: Rig) -> None:
    rig.runs.add(make_run("b1"))
    claimed = rig.runs.claim_next("w-1", later(1))
    assert claimed is not None

    assert rig.start.execute(claimed) == claimed
    assert rig.runs.changes == []


def test_the_date_check_wins_over_a_cancel_recorded_meanwhile(rig: Rig) -> None:
    claimed = rig.claimed(NOT_SERVED)
    rig.runs.meanwhile = lambda: rig.runs.save(replace(rig.stored(), cancel_requested_at=later(2)))

    started = rig.start.execute(claimed)

    assert started.state is RunState.FAILED
    assert started.failure is not None
    assert started.failure.code == DATE_NOT_SERVED
    assert started.cancel_requested_at == later(2)
    assert all(item.failure_code != RUN_CANCELLED for item in started.steps)
    assert all(item.state is StepState.CANCELLED for item in started.steps)
