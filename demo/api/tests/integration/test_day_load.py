"""The day of a stored version on PostgreSQL: a fixed number of reads, whatever the slot count
(constraint 12). The statement count is asserted; the wall clock is printed only, since a
wall-clock assert inside the gate fails on a slow runner."""

import time
from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any

import pytest
from sqlalchemy import Engine, event

from pricing_demo.application.use_cases.get_day import DayView, GetDay
from pricing_demo.application.use_cases.get_system_status import GetSystemStatus
from pricing_demo.domain.traveller_simulation import BalancedScore, SimulationRule
from pricing_demo.infrastructure.fakes.clock import FixedClock
from pricing_demo.infrastructure.persistence.builds import PostgresBuilds
from pricing_demo.infrastructure.persistence.city_datasets import PostgresCityDatasets
from pricing_demo.infrastructure.persistence.component_reports import PostgresComponentReports
from pricing_demo.infrastructure.persistence.pricing_versions import PostgresPricingVersions
from pricing_demo.infrastructure.persistence.run_repository import PostgresRunRepository
from pricing_demo.infrastructure.persistence.slot_summaries import PostgresSlotSummaries
from pricing_demo.infrastructure.persistence.solves import PostgresSolves
from pricing_demo.infrastructure.persistence.storage_probe import StorageProbe
from pricing_demo.infrastructure.persistence.worker_registry import PostgresWorkerRegistry
from tests.support.pricing_versions import insert_day_version
from tests.support.runs import insert_day_runs, later
from tests.support.simulations import insert_day_simulations

pytestmark = pytest.mark.integration

INSTANCE_VERSION = "geneva-3km.v1"
HUB_PAIRS = 1806
THIRTEEN = tuple(f"{hour:02d}00" for hour in range(6, 19))
# The reads of `GetDay`, ARCHITECTURE.md § 12.2: the version and its slots 2, the system status
# 6, the summaries 1, the runs with their steps 2, the priced-ness at most 2, the build run 2.
STATEMENT_CAP = 15
NOW = later(9000)


def stored_day(engine: Engine, letter: str, times: tuple[str, ...]) -> str:
    version = insert_day_version(engine, INSTANCE_VERSION, letter, times, HUB_PAIRS)
    slot_ids = [f"{version}.{time}" for time in times]
    insert_day_simulations(engine, version, slot_ids, BalancedScore())
    insert_day_runs(engine, version, INSTANCE_VERSION, slot_ids)
    return version


def get_day(engine: Engine) -> GetDay:
    """`GetDay` over the PostgreSQL adapters, wired as `bootstrap.py` wires it."""
    status = GetSystemStatus(
        StorageProbe(engine),
        PostgresComponentReports(engine),
        PostgresCityDatasets(engine),
        FixedClock(NOW),
    )
    return GetDay(
        PostgresPricingVersions(engine),
        status.execute,
        PostgresSlotSummaries(engine),
        PostgresRunRepository(engine),
        PostgresSolves(engine),
        PostgresBuilds(engine),
    )


@contextmanager
def counted(engine: Engine) -> Iterator[list[str]]:
    statements: list[str] = []

    def record(*args: Any) -> None:
        statements.append(args[2])

    event.listen(engine, "before_cursor_execute", record)
    try:
        yield statements
    finally:
        event.remove(engine, "before_cursor_execute", record)


def second_call(engine: Engine, version: str) -> tuple[DayView, int, float]:
    """The day read twice: the first call warms the engine (its first connect runs the
    dialect's own set-up queries); the second is counted and timed."""
    use_case = get_day(engine)
    use_case.execute(version)
    with counted(engine) as statements:
        started = time.perf_counter()
        view = use_case.execute(version)
        elapsed = time.perf_counter() - started
    return view, len(statements), elapsed


def test_the_day_of_a_stored_13_slot_version_reads_at_most_15_statements(
    migrated_database: Engine,
) -> None:
    engine = migrated_database
    PostgresWorkerRegistry(engine).register(
        "w-1", "host", 1, NOW, None, SimulationRule.of(BalancedScore()).record()
    )
    thirteen = stored_day(engine, "A", THIRTEEN)
    one = stored_day(engine, "B", ("0800",))

    view, count, elapsed = second_call(engine, thirteen)
    _, count_one, elapsed_one = second_call(engine, one)

    print(
        f"GET day: 13 slots of {HUB_PAIRS} hub pairs {elapsed:.3f} s ({count} statements); "
        f"1 slot {elapsed_one:.3f} s ({count_one} statements)"
    )
    assert [item.state for item in view.slots] == ["summarised"] * 13
    assert view.figures is not None
    assert view.figures.runs == 13
    # The day run's 13 rows, the first slot's cancelled re-run, the simulation run's 13 rows.
    assert view.compute_time.totals.runs == 27
    assert view.compute_time.instance_build is not None
    assert count <= STATEMENT_CAP
    assert count == count_one
