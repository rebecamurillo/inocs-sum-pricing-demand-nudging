"""What `PostgresRunRepository` writes of a run's steps.

A day run has four steps per slot (52 for the 13 slots of a Play day) and is updated several
times per step. Writing every step row at each update made the statements of a run grow with
the square of its steps: `play-data` on the sample set spent most of its time there.
"""

from collections.abc import Iterator
from dataclasses import replace

import pytest
from sqlalchemy import Engine, event

from pricing_demo.domain.runs import (
    RunKind,
    RunScope,
    RunState,
    RunStep,
    StepName,
    StepState,
    request_cancellation,
)
from pricing_demo.infrastructure.persistence.worker_registry import PostgresWorkerRegistry
from tests.support.instances import SeedingRunRepository
from tests.support.runs import T0, later, make_run, step

pytestmark = pytest.mark.integration

SLOT_STEPS = (
    StepName.ROUTES,
    StepName.TRAVELLERS_AND_BIKES,
    StepName.PRICING_MODEL,
    StepName.TRAVELLER_SIMULATION,
)
SLOT_COUNT = 13


def day_steps() -> tuple[RunStep, ...]:
    """The four steps of each of 13 slots, without the slot ids (a foreign key to stored slots)."""
    return tuple(
        step(4 * index + offset, name)
        for index in range(SLOT_COUNT)
        for offset, name in enumerate(SLOT_STEPS, 1)
    )


@pytest.fixture
def step_updates(migrated_database: Engine) -> Iterator[list[str]]:
    """The `UPDATE run_steps` statements sent to the database, as they are sent."""
    seen: list[str] = []

    def record(conn: object, cursor: object, statement: str, *rest: object) -> None:
        if statement.lstrip().upper().startswith("UPDATE RUN_STEPS"):
            seen.append(statement)

    event.listen(migrated_database, "before_cursor_execute", record)
    yield seen
    event.remove(migrated_database, "before_cursor_execute", record)


def test_update_writes_only_the_steps_the_change_changed(
    migrated_database: Engine, step_updates: list[str]
) -> None:
    repository = SeedingRunRepository(migrated_database)
    run = make_run(
        "day",
        kind=RunKind.PRICING,
        scope=RunScope.DAY,
        state=RunState.RUNNING,
        started_at=T0,
        steps=day_steps(),
    )
    repository.add(run)
    assert len(run.steps) == 52

    updated = repository.update(
        "day",
        lambda stored: replace(
            stored,
            steps=tuple(
                replace(item, state=StepState.RUNNING, started_at=later(1))
                if item.position == 7
                else item
                for item in stored.steps
            ),
        ),
    )

    assert len(step_updates) == 1
    assert repository.get("day") == updated
    assert [item.state for item in updated.steps if item.position != 7] == [StepState.PENDING] * 51
    assert updated.steps[6].state is StepState.RUNNING


def test_update_of_the_run_alone_writes_no_step(
    migrated_database: Engine, step_updates: list[str]
) -> None:
    repository = SeedingRunRepository(migrated_database)
    repository.add(
        make_run(
            "day",
            kind=RunKind.PRICING,
            scope=RunScope.DAY,
            state=RunState.RUNNING,
            started_at=T0,
            steps=day_steps(),
        )
    )

    updated = repository.update("day", lambda stored: request_cancellation(stored, later(3)))

    assert step_updates == []
    assert updated.cancel_requested_at == later(3)
    assert repository.get("day") == updated


def test_claim_next_writes_no_step(migrated_database: Engine, step_updates: list[str]) -> None:
    repository = SeedingRunRepository(migrated_database)
    PostgresWorkerRegistry(migrated_database).register("w-1", "h", 1, T0)
    repository.add(make_run("day", kind=RunKind.PRICING, scope=RunScope.DAY, steps=day_steps()))

    claimed = repository.claim_next("w-1", later(5))

    assert claimed is not None
    assert step_updates == []
    assert repository.get("day") == claimed
    assert claimed.state is RunState.RUNNING


def test_save_overwrites_every_step(migrated_database: Engine, step_updates: list[str]) -> None:
    # `save` has not read the stored run: it cannot know which steps differ.
    repository = SeedingRunRepository(migrated_database)
    run = make_run("day", kind=RunKind.PRICING, scope=RunScope.DAY, steps=day_steps())
    repository.add(run)
    cancelled = replace(
        run,
        state=RunState.CANCELLED,
        finished_at=later(2),
        steps=tuple(replace(item, state=StepState.CANCELLED) for item in run.steps),
    )

    repository.save(cancelled)

    assert len(step_updates) == 52
    assert repository.get("day") == cancelled
