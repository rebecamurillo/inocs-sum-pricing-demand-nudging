"""`RunPlaySet` while it waits (p1 retrospective, F5): what it tells its listener as the days
run, what it does when no worker reports, and what a second call does after the first one was
stopped or interrupted. On the rig of `test_run_play_set.py`, with a waiter that scripts the
worker's presence."""

import threading
from dataclasses import dataclass, field
from datetime import timedelta

import pytest

from pricing_demo.application.use_cases.run_play_set import PlayDataWatch
from pricing_demo.domain.failure_codes import SOLVER_NO_SOLUTION
from pricing_demo.domain.play_data import (
    BuildAwaited,
    DayEnded,
    DaysStored,
    FailedSlot,
    NoWorkerRunning,
    NoWorkerSeen,
    PlayDataEvent,
    PlayDataReport,
    SlotRerun,
    WorkerSeenAgain,
    play_data_exit_code,
)
from pricing_demo.domain.runs import RunKind, RunState
from tests.unit.application.test_run_play_set import CELL_0, DATASET, Rig, all_priced, fail_at

CELL_1 = "d1-8_d2-0p5_d3-yes_d4-3"
DAYS = [CELL_0, CELL_1, "model-default"]


class GaveUp(Exception):
    """The scripted waiter was asked to wait more often than the test allows."""


@dataclass
class Scene:
    """A waiter that scripts the worker: absent before the wait `present_from` (never present
    when None); once present it reports at every wait, and ends the queued runs from the wait
    `ends_from` on. `interrupt_at` raises `KeyboardInterrupt` at that wait, as Ctrl-C does."""

    rig: Rig
    present_from: int | None = None
    ends_from: int = 1
    interrupt_at: int | None = None
    give_up_after: int = 100
    calls: int = 0

    def wait(self, seconds: float, wake: threading.Event) -> bool:
        assert seconds == 5.0
        self.calls += 1
        if self.calls > self.give_up_after:
            raise GaveUp(self.calls)
        if self.calls == self.interrupt_at:
            raise KeyboardInterrupt
        memory = self.rig.builds
        memory.clock.advance(timedelta(seconds=seconds))
        if self.present_from is None or self.calls < self.present_from:
            return False
        memory.runs.record_worker_heartbeat(memory.clock.now())
        if self.calls >= self.ends_from:
            for run in memory.runs.list_by_states([RunState.QUEUED, RunState.RUNNING]):
                self.rig.worker.end(run)
        return False


@dataclass
class Listener:
    events: list[PlayDataEvent] = field(default_factory=list)
    # The number of waits made when each event arrived.
    at: list[int] = field(default_factory=list)
    scene: Scene | None = None

    def __call__(self, event: PlayDataEvent) -> None:
        self.events.append(event)
        self.at.append(0 if self.scene is None else self.scene.calls)

    def of(self, kind: type) -> list[PlayDataEvent]:
        return [event for event in self.events if isinstance(event, kind)]


def built(rig: Rig) -> str:
    """The set's instance version, already built: the call goes straight to the days."""
    (version,) = rig.add_instance("play-fixture", DATASET, [(rig.expected(), RunState.SUCCEEDED)])
    return version


def run(
    rig: Rig,
    scene: Scene | None,
    listener: Listener | None = None,
    *,
    stop_without_worker: bool = False,
) -> PlayDataReport:
    # The waiter is the use case's only way to let time pass: the scene takes its place.
    rig.use_case._waiter = rig.worker if scene is None else scene
    if listener is not None:
        listener.scene = scene
    watch = PlayDataWatch(stop_without_worker=stop_without_worker, notify=listener)
    return rig.use_case.execute("fixture", watch)


def pricing_runs(rig: Rig) -> list[tuple[str, RunState]]:
    return [
        (run.subject.id, run.state)
        for run in rig.builds.runs.list_by_states(list(RunState))
        if run.kind is RunKind.PRICING
    ]


@pytest.fixture
def rig() -> Rig:
    return Rig()


def test_each_day_that_ends_is_told_with_the_count_and_the_failed_days(rig: Rig) -> None:
    rig.worker.verdict = fail_at(CELL_0, "0900")(rig)
    listener = Listener()

    report = run(rig, None, listener)

    (build,) = rig.build_runs()
    assert listener.events == [
        BuildAwaited(report.instance_version_id, build.id),
        DaysStored(total=3, finished=0, to_rerun=0, awaited=3),
        DayEnded(
            1,
            3,
            CELL_0,
            (FailedSlot("0900", "pricing_model", SOLVER_NO_SOLUTION),),
            (CELL_0,),
        ),
        DayEnded(2, 3, CELL_1, (), (CELL_0,)),
        DayEnded(3, 3, "model-default", (), (CELL_0,)),
    ]
    assert [item.state for item in report.days] == ["failed", "succeeded", "succeeded"]


def test_a_second_call_tells_what_is_not_computed_again_and_what_is_run_again(rig: Rig) -> None:
    rig.worker.verdict = fail_at(CELL_0, "0900")(rig)
    run(rig, None)
    rig.worker.verdict = all_priced
    before = pricing_runs(rig)
    listener = Listener()

    report = run(rig, None, listener)

    assert listener.events == [
        DaysStored(total=3, finished=2, to_rerun=1, awaited=0),
        SlotRerun(CELL_0, "0900"),
        DayEnded(3, 3, CELL_0, (), ()),
    ]
    # The two finished days got no run; the failed day got one run, of its unpriced slot.
    after = pricing_runs(rig)
    assert after[: len(before)] == before
    (added,) = after[len(before) :]
    assert added == (report.days[0].version_id, RunState.SUCCEEDED)
    assert play_data_exit_code(report) == 0


def test_a_day_that_fails_again_is_told_failed_after_its_rerun(rig: Rig) -> None:
    rig.worker.verdict = fail_at(CELL_0, "0800")(rig)
    run(rig, None)
    listener = Listener()

    run(rig, None, listener)

    assert listener.events[0] == DaysStored(total=3, finished=2, to_rerun=1, awaited=0)
    assert listener.events[1] == SlotRerun(CELL_0, "0800")
    (ended,) = listener.of(DayEnded)
    assert isinstance(ended, DayEnded)
    assert (ended.done, ended.total, ended.day_id, ended.failed_days) == (3, 3, CELL_0, (CELL_0,))
    assert [slot.slot for slot in ended.failed_slots] == ["0800", "0900"]


def test_without_a_worker_it_says_so_once_after_a_minute_and_keeps_waiting(rig: Rig) -> None:
    built(rig)
    scene = Scene(rig, present_from=20)
    listener = Listener()

    report = run(rig, scene, listener)

    assert listener.events[0] == DaysStored(total=3, finished=0, to_rerun=0, awaited=3)
    assert listener.of(NoWorkerSeen) == [NoWorkerSeen(silent_s=60.0, pending_runs=3)]
    # Said after twelve waits of 5 s, then nothing more until the worker reports at wait 20.
    assert listener.at[1] == 12
    assert listener.events[2] == WorkerSeenAgain()
    assert listener.at[2] == 20
    assert [event.day_id for event in listener.events[3:] if isinstance(event, DayEnded)] == DAYS
    assert len(listener.events) == 6
    assert [item.state for item in report.days] == ["succeeded"] * 3


def test_a_shorter_wait_is_an_option(rig: Rig) -> None:
    built(rig)
    scene = Scene(rig, present_from=20)
    listener = Listener(scene=scene)
    rig.use_case._waiter = scene

    rig.use_case.execute("fixture", PlayDataWatch(no_worker_after_s=10.0, notify=listener))

    assert listener.of(NoWorkerSeen) == [NoWorkerSeen(silent_s=10.0, pending_runs=3)]
    assert listener.at[1] == 2


def test_asked_to_stop_without_a_worker_it_stops_and_leaves_the_runs_queued(rig: Rig) -> None:
    built(rig)
    scene = Scene(rig)

    with pytest.raises(NoWorkerRunning) as caught:
        run(rig, scene, stop_without_worker=True)

    assert (caught.value.silent_s, caught.value.pending_runs) == (60.0, 3)
    assert "60 s" in str(caught.value)
    assert scene.calls == 12
    assert [state for _, state in pricing_runs(rig)] == [RunState.QUEUED] * 3


def test_a_call_after_a_stop_resumes_the_queued_runs_and_adds_none(rig: Rig) -> None:
    built(rig)
    with pytest.raises(NoWorkerRunning):
        run(rig, Scene(rig), stop_without_worker=True)
    names = rig.version_names()
    queued = [version for version, _ in pricing_runs(rig)]
    listener = Listener()

    report = run(rig, None, listener, stop_without_worker=True)

    assert rig.version_names() == names
    assert pricing_runs(rig) == [(version, RunState.SUCCEEDED) for version in queued]
    assert listener.events[0] == DaysStored(total=3, finished=0, to_rerun=0, awaited=3)
    assert play_data_exit_code(report) == 0


def test_the_build_too_is_not_waited_for_without_a_worker(rig: Rig) -> None:
    scene = Scene(rig)
    listener = Listener()

    with pytest.raises(NoWorkerRunning) as caught:
        run(rig, scene, listener, stop_without_worker=True)

    (build,) = rig.build_runs()
    assert build.state is RunState.QUEUED
    assert listener.events == [BuildAwaited("play-fixture.v1", build.id)]
    assert caught.value.pending_runs == 1
    assert rig.version_names() == []


def test_a_worker_that_reports_without_ending_a_run_is_not_said_absent(rig: Rig) -> None:
    built(rig)
    # Busy with another run for 40 waits (200 s): it reports, and ends nothing of the set.
    scene = Scene(rig, present_from=1, ends_from=40)
    listener = Listener()

    report = run(rig, scene, listener, stop_without_worker=True)

    assert listener.of(NoWorkerSeen) == []
    assert scene.calls == 40
    assert [item.state for item in report.days] == ["succeeded"] * 3


def test_a_worker_that_stops_reporting_during_a_run_is_said_absent(rig: Rig) -> None:
    built(rig)
    listener = Listener()
    claimed: list[str] = []

    class Dying(Scene):
        """Claims the first queued run at the first wait, reports once, then is gone."""

        def wait(self, seconds: float, wake: threading.Event) -> bool:
            super().wait(seconds, wake)
            if self.calls == 1:
                now = rig.builds.clock.now()
                run = rig.builds.runs.claim_next("w-1", now)
                assert run is not None
                claimed.append(run.id)
                rig.builds.runs.record_worker_heartbeat(now)
            return False

    scene = Dying(rig)

    with pytest.raises(NoWorkerRunning) as caught:
        run(rig, scene, listener, stop_without_worker=True)

    # The report of the first wait starts the minute again: thirteen waits in all.
    assert scene.calls == 13
    assert caught.value.pending_runs == 3
    states = [state for _, state in pricing_runs(rig)]
    assert states == [RunState.RUNNING, RunState.QUEUED, RunState.QUEUED]
    assert len(claimed) == 1


def test_an_interrupted_call_leaves_the_runs_queued_and_the_next_call_adds_none(rig: Rig) -> None:
    built(rig)
    with pytest.raises(KeyboardInterrupt):
        run(rig, Scene(rig, interrupt_at=1))
    names = rig.version_names()
    queued = pricing_runs(rig)
    assert [state for _, state in queued] == [RunState.QUEUED] * 3

    report = run(rig, None)

    assert rig.version_names() == names
    assert pricing_runs(rig) == [(version, RunState.SUCCEEDED) for version, _ in queued]
    assert [item.state for item in report.days] == ["succeeded"] * 3


def test_days_the_worker_finished_after_an_interruption_are_not_computed_again(rig: Rig) -> None:
    built(rig)
    with pytest.raises(KeyboardInterrupt):
        run(rig, Scene(rig, interrupt_at=1))
    # The worker went on with the queued runs while no command was waiting.
    for queued in rig.builds.runs.list_by_states([RunState.QUEUED]):
        rig.worker.end(queued)
    ended = pricing_runs(rig)
    scene = Scene(rig, give_up_after=0)
    listener = Listener()

    report = run(rig, scene, listener)

    assert scene.calls == 0
    assert listener.events == [DaysStored(total=3, finished=3, to_rerun=0, awaited=0)]
    assert pricing_runs(rig) == ended
    assert [item.state for item in report.days] == ["succeeded"] * 3
    assert play_data_exit_code(report) == 0
