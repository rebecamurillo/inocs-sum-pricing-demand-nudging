"""The failures a slot reads are those of the routes artefact its `slot_steps` row names, even
when another version's run produced that artefact (a slot that kept the routes of another),
and only those of its own slot's routes step in a run of several slots."""

import threading
from datetime import date
from pathlib import Path

from pricing_demo.domain.pricing_versions import DraftDay, DraftSlot, new_draft_goals
from pricing_demo.domain.runs import StepName, StepState
from pricing_demo.infrastructure.fakes.trip_reads import InMemoryTripReads
from tests.support.pricing_runs import INSTANCE_VERSION, PricingRig, slot_id_of
from tests.support.runs import T0
from tests.support.trips import ROUTE_FAILURES


def reads_of(rig: PricingRig) -> InMemoryTripReads:
    base = rig.rig
    return InMemoryTripReads(
        base.instances,
        base.datasets,
        base.artifacts,
        base.read_model,
        base.route_failures,
        base.runs,
    )


def test_a_slot_that_kept_the_routes_of_another_reads_their_failures(tmp_path: Path) -> None:
    rig = PricingRig(tmp_path, route_failures=ROUTE_FAILURES)
    first = rig.version()
    rig.run(first)
    second = rig.version(flat_price_per_ride_chf=2.5)

    run = rig.run(second)

    assert rig.step(run, StepName.ROUTES).state is StepState.KEPT
    reads = reads_of(rig)
    found = reads.pair_failures(slot_id_of(second), "H1", "H6")
    assert [(item.query, item.kind) for item in found] == [("pt_bike", "no_route")]
    assert reads.pair_failures(slot_id_of(first), "H1", "H6") == found


def test_each_slot_of_a_run_reads_only_the_failures_of_its_own_routes_step(
    tmp_path: Path,
) -> None:
    rig = PricingRig(tmp_path)
    day = DraftDay(
        date(2025, 3, 10),
        "0800",
        "0900",
        60,
        (DraftSlot("0800", 100, False), DraftSlot("0900", 100, True)),
    )
    version = rig.rig.pricing.create_draft(
        INSTANCE_VERSION, None, new_draft_goals(None), day, None, T0
    ).id
    run = rig.rig.run_pricing.execute(version)
    # Each slot's routes step meets its own failed query.
    for slot, failure in (("0800", ROUTE_FAILURES[0]), ("0900", ROUTE_FAILURES[1])):
        rig.settings.set_pricing_model({"route_failures": [failure]})
        stored = rig.stored(run.id)
        routes = next(
            item
            for item in stored.steps
            if item.step is StepName.ROUTES and item.slot == f"{version}.{slot}"
        )
        assert rig.slot_steps.execute(stored, routes, threading.Event()).failure_code is None

    reads = reads_of(rig)

    first, second = f"{version}.0800", f"{version}.0900"
    assert [item.query for item in reads.pair_failures(first, "H1", "H6")] == ["pt_bike"]
    assert reads.pair_failures(first, "H4", "H1") == []
    assert [item.query for item in reads.pair_failures(second, "H4", "H1")] == ["car"]
    assert reads.pair_failures(second, "H1", "H6") == []
