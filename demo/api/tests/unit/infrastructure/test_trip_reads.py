"""The failures a slot reads are those of the routes artefact its `slot_steps` row names, even
when another version's run produced that artefact (a slot that kept the routes of another)."""

from pathlib import Path

from pricing_demo.domain.city_instances import first_period
from pricing_demo.domain.pricing_versions import new_draft_goals
from pricing_demo.domain.runs import StepName
from pricing_demo.infrastructure.fakes.trip_reads import InMemoryTripReads
from tests.support.builds import SLUG, MemoryBuilds, build_fake_city
from tests.support.pricing_versions import ONE_SLOT_DAY
from tests.support.trips import ROUTE_FAILURES

FIRST = f"{SLUG}.v1"
SECOND = f"{SLUG}.v2"


def test_a_slot_that_kept_the_routes_of_another_reads_their_failures(tmp_path: Path) -> None:
    rig = MemoryBuilds()
    rig.add_draft()
    build_fake_city(rig, tmp_path, ROUTE_FAILURES)
    first = rig.instances.get_version(FIRST)
    dataset = rig.datasets.get("geneva-2026-11-26")
    assert first is not None
    assert dataset is not None
    rig.instances.create_draft(
        SLUG, FIRST, first.parameters, rig.clock.now(), lambda draft: first_period(draft, dataset)
    )
    built = rig.artifacts.links_of(FIRST)
    slots = []
    for instance_version in (FIRST, SECOND):
        version = rig.pricing.create_draft(
            instance_version, None, new_draft_goals(None), ONE_SLOT_DAY, None, rig.clock.now()
        )
        (slot,) = rig.pricing.slot_ids(version.id)
        for step in (StepName.ROUTES, StepName.TRAVELLERS_AND_BIKES):
            rig.artifacts.link_slot(slot, step, built[step])
        slots.append(slot)
    reads = InMemoryTripReads(
        rig.instances, rig.datasets, rig.artifacts, rig.read_model, rig.route_failures, rig.runs
    )

    found = reads.pair_failures(slots[1], "H1", "H6")

    assert [(item.query, item.kind) for item in found] == [("pt_bike", "no_route")]
    assert reads.pair_failures(slots[0], "H1", "H6") == found
