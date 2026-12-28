"""`play-data`: the rules of turning a Play set into stored days (CAP-5, PA-5, AD-3).

A stored day is a pricing version named `play/{set}/{day id}/{inputs hash}`. The hash covers
every input the day is priced with, so a day whose inputs changed gets a new name and a new
version, and the old one is never reused. Here: the first-Tuesday rule of a set's date, the
instance parameters a set expects, the hash and the name, the failed slots of a day, the
`runs.json` document and the command's exit code. Pure: no I/O, no clock.
"""

import hashlib
import json
from collections.abc import Collection, Mapping, Sequence
from dataclasses import dataclass
from datetime import date
from typing import Literal

from pricing_demo.domain.city_instances import InstanceParameters, Number
from pricing_demo.domain.errors import DomainError
from pricing_demo.domain.play_sets import PlayDay, PlayDayGrid
from pricing_demo.domain.runs import Run, StepState

# Seconds between two reads of the runs the command waits for.
PLAY_DATA_POLL_S = 5.0
# Seconds without a new report of any worker and without a run ending, after which the command
# says that no worker seems to be running. A worker reports every 5 s, also during a step.
NO_WORKER_AFTER_S = 60.0
TUESDAY = 1
INPUTS_HASH_LENGTH = 12
EXIT_SUCCEEDED = 0
EXIT_SLOT_FAILED = 3
EXIT_NO_WORKER = 4

PlayDayState = Literal["succeeded", "failed"]


class NoWorkerRunning(DomainError):
    """The command was asked to stop when no worker seems to be running, and none reported
    while runs waited. The runs stay queued: the same command resumes them."""

    def __init__(self, silent_s: float, pending_runs: int) -> None:
        self.silent_s = silent_s
        self.pending_runs = pending_runs
        super().__init__(
            f"No worker has reported for {silent_s:.0f} s while {pending_runs} "
            f"{'run waits' if pending_runs == 1 else 'runs wait'}."
        )


class NoTuesdayOffered(DomainError):
    """A set's date is `first-tuesday` and no Tuesday is among the dates offered."""

    def __init__(self, dates_count: int) -> None:
        self.dates_count = dates_count
        super().__init__(f"No Tuesday is among the {dates_count} dates offered.")


class PlayBuildFailed(DomainError):
    """The build of the set's city instance version did not succeed."""

    def __init__(self, version_id: str, run_id: str, failure_code: str | None) -> None:
        self.version_id = version_id
        self.run_id = run_id
        self.failure_code = failure_code
        super().__init__(
            f"The build {run_id} of the instance version {version_id} did not succeed "
            f"({failure_code or 'no failure code'})."
        )


def first_tuesday(dates: Sequence[date]) -> date:
    """The earliest Tuesday among `dates`; `NoTuesdayOffered` when there is none."""
    for item in sorted(dates):
        if item.weekday() == TUESDAY:
            return item
    raise NoTuesdayOffered(len(dates))


def expected_parameters(
    defaults: InstanceParameters, named: Mapping[str, Number]
) -> InstanceParameters:
    """The parameters of a set's instance version: the package defaults for the data set,
    each parameter the set names replacing its default."""
    return defaults.replacing(named)


def day_inputs_hash(
    day: PlayDay, grid: PlayDayGrid, resolved_date: date, instance_version_id: str
) -> str:
    """The first 12 hex of the sha256 of the canonical JSON of the day's complete inputs: its
    goals, stock rule, stock scale, day (from, to, every, resolved date), levels and city
    instance version. Numbers are floats, so 8 and 8.0 hash alike."""
    payload = {
        "goals": {name: float(value) for name, value in day.goals.items()},
        "stock_rule": day.stock_rule,
        "stock_scale": float(day.stock_scale),
        "day": {
            "from": grid.from_,
            "to": grid.to,
            "every": grid.every,
            "date": resolved_date.isoformat(),
        },
        "levels": {time: int(level) for time, level in grid.levels.items()},
        "instance_version_id": instance_version_id,
    }
    canonical = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=True)
    return hashlib.sha256(canonical.encode("ascii")).hexdigest()[:INPUTS_HASH_LENGTH]


def play_version_name(set_id: str, day_id: str, inputs_hash: str) -> str:
    """The name of a stored day: its identity, since a day id does not encode option values."""
    return f"play/{set_id}/{day_id}/{inputs_hash}"


@dataclass(frozen=True)
class FailedSlot:
    """An unpriced slot (`HHMM`) with the step and code of its last failed step; both None when
    none of its steps failed (a cancelled run)."""

    slot: str
    step: str | None
    code: str | None

    def as_json(self) -> dict[str, object]:
        return {"slot": self.slot, "step": self.step, "code": self.code}


def failed_slots(
    slot_ids: Sequence[str], priced: Collection[str], runs: Sequence[Run]
) -> tuple[FailedSlot, ...]:
    """Each slot of `slot_ids` (time order) not in `priced`, with the last failed step of that
    slot across `runs` (queue order)."""
    found: list[FailedSlot] = []
    for slot_id in slot_ids:
        if slot_id in priced:
            continue
        failed = [
            item
            for run in runs
            for item in run.steps
            if item.slot == slot_id and item.state is StepState.FAILED
        ]
        last = failed[-1] if failed else None
        found.append(
            FailedSlot(
                slot_id.rsplit(".", 1)[-1],
                None if last is None else last.step.value,
                None if last is None else last.failure_code,
            )
        )
    return tuple(found)


@dataclass(frozen=True)
class BuildAwaited:
    """The command waits for the build of the set's city instance version."""

    version_id: str
    run_id: str


@dataclass(frozen=True)
class DaysStored:
    """Every day of the set has its version: `finished` ended before this call with every slot
    priced and are not computed again, `to_rerun` ended before it with unpriced slots, which
    are run again, and `awaited` have a run queued or running."""

    total: int
    finished: int
    to_rerun: int
    awaited: int


@dataclass(frozen=True)
class DayEnded:
    """A day has ended in this call (`done` of `total` have, the finished ones included);
    `failed_slots` are its unpriced slots and `failed_days` every failed day so far."""

    done: int
    total: int
    day_id: str
    failed_slots: tuple[FailedSlot, ...]
    failed_days: tuple[str, ...]


@dataclass(frozen=True)
class SlotRerun:
    """An unpriced slot (`HHMM`) of a day that ended before this call is run again."""

    day_id: str
    slot: str


@dataclass(frozen=True)
class NoWorkerSeen:
    """No worker reported and no run ended for `silent_s` seconds; the command goes on waiting."""

    silent_s: float
    pending_runs: int


@dataclass(frozen=True)
class WorkerSeenAgain:
    """A worker reported, or a run ended, after `NoWorkerSeen`."""


PlayDataEvent = BuildAwaited | DaysStored | DayEnded | SlotRerun | NoWorkerSeen | WorkerSeenAgain


@dataclass(frozen=True)
class PlayDayReport:
    day_id: str
    kind: str
    version_id: str
    version_name: str
    inputs_hash: str
    # The version's latest pricing run.
    run_id: str | None
    failed_slots: tuple[FailedSlot, ...]
    # Why this call could not run an unpriced slot again (a refusal of the slot run, e.g. the
    # trip planner's graph changed since the day run); printed by the command, not in
    # `runs.json`.
    refusal: str | None = None

    @property
    def state(self) -> PlayDayState:
        """`succeeded` when every slot of the version is priced."""
        return "failed" if self.failed_slots else "succeeded"

    def as_json(self) -> dict[str, object]:
        return {
            "day_id": self.day_id,
            "kind": self.kind,
            "version_id": self.version_id,
            "version_name": self.version_name,
            "inputs_hash": self.inputs_hash,
            "run_id": self.run_id,
            "state": self.state,
            "failed_slots": [item.as_json() for item in self.failed_slots],
        }


@dataclass(frozen=True)
class PlayDataReport:
    """What one `play-data` call stored: the set, the data set id resolved at its start, the
    instance version, the resolved date and each day in `days_of` order."""

    set_id: str
    dataset_id: str
    instance_version_id: str
    date: date
    days: tuple[PlayDayReport, ...]

    def as_json(self) -> dict[str, object]:
        """The `runs.json` document."""
        return {
            "set": self.set_id,
            "dataset_id": self.dataset_id,
            "instance_version_id": self.instance_version_id,
            "date": self.date.isoformat(),
            "days": [item.as_json() for item in self.days],
        }


def play_data_exit_code(report: PlayDataReport) -> int:
    """0 when every day succeeded, 3 otherwise."""
    if all(item.state == "succeeded" for item in report.days):
        return EXIT_SUCCEEDED
    return EXIT_SLOT_FAILED
