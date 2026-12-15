"""A trip's day row of a stored version on PostgreSQL: a fixed number of reads, whatever the
slot count (constraint 6, NFR-2). The statement count is asserted; the wall clock is printed
only, since a wall-clock assert inside the gate fails on a slow runner."""

import time

import pytest

from pricing_demo.application.result_lookup import ResultLookup
from pricing_demo.application.use_cases.quote_trip_day import QuoteTripDay, TripDayQuote
from pricing_demo.domain.runs import StepName
from pricing_demo.domain.traveller_simulation import BalancedScore
from pricing_demo.infrastructure.persistence.trip_reads import PostgresTripReads
from tests.integration.test_day_load import counted
from tests.integration.test_pricing_runs import INSTANCE_VERSION, Rig, rig  # noqa: F401
from tests.support.pricing_versions import insert_day_version
from tests.support.runs import T0
from tests.support.simulations import insert_day_simulations
from tests.support.trips import near

pytestmark = pytest.mark.integration

TWENTY_FIVE = tuple(f"{hour:02d}{minute:02d}" for hour in range(6, 19) for minute in (0, 30))[:25]


def stored_day(
    base: Rig, letter: str, times: tuple[str, ...], solve_key: str, travellers: str
) -> str:
    """A stored sealed version whose every slot is priced on the solve and the travellers
    artefact of the rig's one-slot day run."""
    version = insert_day_version(base.engine, INSTANCE_VERSION, letter, times, 1)
    slot_ids = [f"{version}.{item}" for item in times]
    for slot_id in slot_ids:
        base.solves.link_stored(solve_key, version, slot_id, T0)
        base.artifacts.link_slot(slot_id, StepName.TRAVELLERS_AND_BIKES, travellers)
    insert_day_simulations(base.engine, version, slot_ids, BalancedScore())
    return version


def second_call(base: Rig, version: str) -> tuple[TripDayQuote, int, float]:
    """The day row read twice: the first call warms the engine; the second is counted and
    timed."""
    use_case = QuoteTripDay(
        ResultLookup(base.pricing, base.solves, base.simulations),
        base.pricing,
        base.solves,
        PostgresTripReads(base.engine),
    )
    use_case.execute(version, near("H4"), near("H5"))
    with counted(base.engine) as statements:
        started = time.perf_counter()
        found = use_case.execute(version, near("H4"), near("H5"))
        elapsed = time.perf_counter() - started
    return found, len(statements), elapsed


def test_trip_quotes_for_a_day_of_25_slots_read_a_fixed_number_of_statements(
    request: pytest.FixtureRequest,
) -> None:
    base: Rig = request.getfixturevalue("rig")
    priced = base.version()
    base.run(priced)
    solve_key = base.key_of(priced)
    travellers = base.artifacts.links_of_slot(f"{priced}.0830")[StepName.TRAVELLERS_AND_BIKES]
    twenty_five = stored_day(base, "Y", TWENTY_FIVE, solve_key, travellers)
    one = stored_day(base, "Z", ("0800",), solve_key, travellers)

    found, count, elapsed = second_call(base, twenty_five)
    found_one, count_one, elapsed_one = second_call(base, one)

    print(
        f"GET trip-quotes/day: 25 slots {elapsed:.3f} s ({count} statements); "
        f"1 slot {elapsed_one:.3f} s ({count_one} statements)"
    )
    assert found.status == "hub_pair"
    assert [item.slot for item in found.slots] == list(TWENTY_FIVE)
    assert [item.state for item in found.slots] == ["priced"] * 25
    assert all(item.cheapest for item in found.slots)
    assert [item.state for item in found_one.slots] == ["priced"]
    assert count == count_one
