"""The TripReads port: one suite, run against the fake and the PostgreSQL adapter, each over a
built fake city whose routes step had two failed queries."""

from dataclasses import dataclass
from pathlib import Path

import pytest

from pricing_demo.application.ports.artifacts import Artifacts
from pricing_demo.application.ports.pricing_versions import PricingVersions
from pricing_demo.application.ports.trip_reads import TripReads
from pricing_demo.domain.pricing_versions import new_draft_goals
from pricing_demo.domain.runs import StepName
from pricing_demo.infrastructure.fakes.trip_reads import InMemoryTripReads
from tests.integration.test_builds import Rig, rig  # noqa: F401
from tests.support.builds import SLUG, MemoryBuilds, build_fake_city
from tests.support.pricing_versions import ONE_SLOT_DAY
from tests.support.runs import T0

VERSION = f"{SLUG}.v1"
# The one slot of a pricing version of the built version, linked to its steps 3-4.
SLOT = f"{VERSION}.A.0830"
# A slot of a pricing version whose slot has no `slot_steps` rows.
UNLINKED = f"{VERSION}.B.0830"
FAILURES = [
    {
        "origin_hub": "H1",
        "destination_hub": "H6",
        "query": "pt_bike",
        "kind": "no_route",
        "message": "no public transport",
    },
    {
        "origin_hub": "H2",
        "destination_hub": "H3",
        "query": "car",
        "kind": "technical",
        "message": "timeout",
    },
]


@dataclass
class Built:
    reads: TripReads
    # The id of a version that was never created.
    unbuilt: str


def link_slot(pricing: PricingVersions, artifacts: Artifacts) -> None:
    """Pricing versions A and B of the built version; A's slot links its steps 3-4."""
    for _ in "AB":
        pricing.create_draft(VERSION, None, new_draft_goals(None), ONE_SLOT_DAY, None, T0)
    links = artifacts.links_of(VERSION)
    for step in (StepName.ROUTES, StepName.TRAVELLERS_AND_BIKES):
        artifacts.link_slot(SLOT, step, links[step])


@pytest.fixture(
    params=[
        pytest.param("fake", id="fake"),
        pytest.param("postgres", id="postgres", marks=pytest.mark.integration),
    ]
)
def built(request: pytest.FixtureRequest, tmp_path: Path) -> Built:
    if request.param == "fake":
        rig = MemoryBuilds()
        rig.add_draft()
        build_fake_city(rig, tmp_path, FAILURES)
        link_slot(rig.pricing, rig.artifacts)
        return Built(
            InMemoryTripReads(
                rig.instances,
                rig.datasets,
                rig.artifacts,
                rig.read_model,
                rig.route_failures,
                rig.runs,
            ),
            f"{SLUG}.v9",
        )
    from pricing_demo.infrastructure.persistence.pricing_versions import PostgresPricingVersions
    from pricing_demo.infrastructure.persistence.trip_reads import PostgresTripReads

    rig_postgres: Rig = request.getfixturevalue("rig")
    rig_postgres.settings.set_pricing_model({"route_failures": FAILURES})
    version = rig_postgres.draft()
    rig_postgres.build.execute(version)
    rig_postgres.process.execute()
    link_slot(PostgresPricingVersions(rig_postgres.engine), rig_postgres.artifacts)
    return Built(PostgresTripReads(rig_postgres.engine), f"{SLUG}.v9")


def test_an_unknown_or_unbuilt_instance_version_has_no_area(built: Built) -> None:
    assert built.reads.area("nope.v1") is None
    assert built.reads.area(built.unbuilt) is None


def test_the_area_of_a_built_version_holds_its_circle_hubs_and_stations(
    built: Built,
) -> None:
    area = built.reads.area(VERSION)

    assert area is not None
    assert area.radius_m == 3000
    assert area.min_od_distance_m == 900
    assert [hub.hub_id for hub in area.hubs] == ["H1", "H2", "H3", "H4", "H5", "H6"]
    assert len(area.stations) == 42
    assert area.bus_shapes is True


def test_the_hub_pairs_of_a_slot_are_those_of_its_travellers_artefact(built: Built) -> None:
    pairs = built.reads.slot_hub_pairs(SLOT)

    assert len(pairs) == 23
    assert ("H1", "H6") not in pairs
    assert ("H1", "H2") in pairs
    assert built.reads.slot_hub_pairs(UNLINKED) == frozenset()


def test_every_station_of_the_area_belongs_to_the_hub_that_lists_it(built: Built) -> None:
    area = built.reads.area(VERSION)

    assert area is not None
    assert len(area.station_hubs) == 42
    assert area.station_hubs["pts_FAKEH30"] == "H3"
    assert area.station_hubs["bss_fake_H4_1"] == "H4"


def test_the_options_of_a_pair_come_by_arc_id(built: Built) -> None:
    options = built.reads.pair_options(SLOT, "H1", "H3")

    assert sorted(option.mode for option in options) == ["car", "pt_bike", "pt_only"]
    assert [option.arc_id for option in options] == sorted(option.arc_id for option in options)
    assert {(option.origin_hub, option.destination_hub) for option in options} == {("H1", "H3")}


def test_a_pair_without_options_and_a_slot_without_slot_steps_have_none(built: Built) -> None:
    assert built.reads.pair_options(SLOT, "H3", "H4") == []
    assert built.reads.pair_options(SLOT, "H1", "H6") == []
    assert built.reads.pair_options(UNLINKED, "H1", "H3") == []


def test_the_failures_of_a_pair_are_those_of_the_routes_run(built: Built) -> None:
    found = built.reads.pair_failures(SLOT, "H1", "H6")

    assert [(item.query, item.kind) for item in found] == [("pt_bike", "no_route")]
    assert [item.query for item in built.reads.pair_failures(SLOT, "H2", "H3")] == ["car"]
    assert built.reads.pair_failures(SLOT, "H1", "H3") == []


def test_a_slot_without_slot_steps_has_no_failures(built: Built) -> None:
    assert built.reads.pair_failures(UNLINKED, "H1", "H6") == []
