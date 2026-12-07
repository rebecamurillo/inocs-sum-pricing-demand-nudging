"""The reads behind a trip's day row (`/trip-quotes/day`): one suite for the four port methods
that read every slot at once (`Solves.pair_rows_by_slot`, `Artifacts.links_of_slots`,
`ReadModel.route_options_of_pair_in`, `TripReads.pair_options_by_slot`), run against the fakes
and the PostgreSQL adapters over a built fake city and a one-slot day run."""

from dataclasses import dataclass
from pathlib import Path

import pytest

from pricing_demo.application.ports.artifacts import Artifacts
from pricing_demo.application.ports.read_model import ReadModel
from pricing_demo.application.ports.solves import Solves
from pricing_demo.application.ports.trip_reads import TripReads
from pricing_demo.domain.runs import StepName
from pricing_demo.infrastructure.fakes.trip_reads import InMemoryTripReads
from tests.integration.test_pricing_runs import Rig, rig  # noqa: F401
from tests.support.builds import SLUG
from tests.support.pricing_runs import PricingRig

INSTANCE_VERSION = f"{SLUG}.v1"
# Pricing version A ran its one-slot day; B never ran: its slot has no `slot_steps` row and no
# solve.
PRICED = f"{INSTANCE_VERSION}.A"
SLOT = f"{PRICED}.0830"
UNRUN = f"{INSTANCE_VERSION}.B"
UNLINKED = f"{UNRUN}.0830"


@dataclass
class Stored:
    solves: Solves
    artifacts: Artifacts
    read_model: ReadModel
    reads: TripReads


@pytest.fixture(
    params=[
        pytest.param("fake", id="fake"),
        pytest.param("postgres", id="postgres", marks=pytest.mark.integration),
    ]
)
def stored(request: pytest.FixtureRequest, tmp_path: Path) -> Stored:
    if request.param == "fake":
        fake = PricingRig(tmp_path)
        fake.run(fake.version())
        fake.version()
        base = fake.rig
        return Stored(
            base.solves,
            base.artifacts,
            base.read_model,
            InMemoryTripReads(
                base.instances,
                base.datasets,
                base.artifacts,
                base.read_model,
                base.route_failures,
                base.runs,
            ),
        )
    from pricing_demo.infrastructure.persistence.read_model import PostgresReadModel
    from pricing_demo.infrastructure.persistence.trip_reads import PostgresTripReads

    rig_postgres: Rig = request.getfixturevalue("rig")
    rig_postgres.run(rig_postgres.version())
    rig_postgres.version()
    engine = rig_postgres.engine
    return Stored(
        rig_postgres.solves,
        rig_postgres.artifacts,
        PostgresReadModel(engine),
        PostgresTripReads(engine),
    )


def test_the_rows_of_a_pair_come_by_slot_from_the_versions_solves(stored: Stored) -> None:
    key = stored.solves.solve_key_of(PRICED, SLOT)
    assert key is not None
    expected = [
        row
        for row in stored.solves.rows(key)
        if (row.origin_hub, row.destination_hub) == ("H1", "H3")
    ]

    found = stored.solves.pair_rows_by_slot(PRICED, "H1", "H3")

    assert expected
    assert found == {SLOT: expected}


def test_a_pair_without_rows_and_a_version_without_solves_have_no_slot(stored: Stored) -> None:
    assert stored.solves.pair_rows_by_slot(PRICED, "H1", "H1") == {}
    assert stored.solves.pair_rows_by_slot(UNRUN, "H1", "H3") == {}
    assert stored.solves.pair_rows_by_slot("nope.v1.A", "H1", "H3") == {}


def test_the_links_of_slots_name_each_linked_slots_artefact_of_the_step(stored: Stored) -> None:
    links = stored.artifacts.links_of_slot(SLOT)

    for step in (StepName.ROUTES, StepName.TRAVELLERS_AND_BIKES):
        assert stored.artifacts.links_of_slots([SLOT, UNLINKED], step) == {SLOT: links[step]}
    assert stored.artifacts.links_of_slots([], StepName.ROUTES) == {}


def test_the_options_of_a_pair_come_by_key_in_arc_order(stored: Stored) -> None:
    key = stored.artifacts.links_of_slot(SLOT)[StepName.TRAVELLERS_AND_BIKES]

    found = stored.read_model.route_options_of_pair_in([key, "no-such-key"], "H1", "H3")

    assert found == {key: stored.read_model.route_options_of_pair(key, "H1", "H3")}
    assert found[key]
    assert stored.read_model.route_options_of_pair_in([key], "H3", "H4") == {}
    assert stored.read_model.route_options_of_pair_in([], "H1", "H3") == {}


def test_the_options_of_a_pair_by_slot_are_those_of_each_slots_travellers_artefact(
    stored: Stored,
) -> None:
    found = stored.reads.pair_options_by_slot([SLOT, UNLINKED], "H1", "H3")

    assert found == {SLOT: stored.reads.pair_options(SLOT, "H1", "H3")}
    assert stored.reads.pair_options_by_slot([SLOT], "H3", "H4") == {}
    assert stored.reads.pair_options_by_slot([], "H1", "H3") == {}
