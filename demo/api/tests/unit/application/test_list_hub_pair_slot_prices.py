from datetime import date

import pytest

from pricing_demo.application.ports.artifacts import Artifact
from pricing_demo.application.ports.read_model import IngestionBatch
from pricing_demo.application.use_cases.list_hub_pair_slot_prices import (
    HubRef,
    ListHubPairSlotPrices,
)
from pricing_demo.domain.numbers import OptionalNumber
from pricing_demo.domain.pair_constants import PairConstant
from pricing_demo.domain.pricing_versions import (
    DraftDay,
    DraftSlot,
    NoResult,
    PricingVersionNotFound,
    new_draft_goals,
)
from pricing_demo.domain.read_model import HubRow, RouteOptionRow
from pricing_demo.domain.runs import RunKind, RunState, StepName
from pricing_demo.domain.solves import SolveRow
from pricing_demo.infrastructure.fakes.package_fingerprints import FAKE_FINGERPRINT
from tests.support.builds import MemoryBuilds
from tests.support.pricing_versions import price_slot
from tests.support.runs import T0, later, make_run

INSTANCE = "geneva-3km.v1"
TIMES = ("0800", "0900", "1000")
DAY = DraftDay(
    date(2025, 3, 10),
    "0800",
    "1000",
    60,
    tuple(DraftSlot(time, 100, time == "1000") for time in TIMES),
)


def option(arc: str, origin: str, destination: str, k: int = 1) -> RouteOptionRow:
    return RouteOptionRow(arc, origin, destination, "pt_bike", 600.0, 0.0, 3000.0, (), None, k)


def bike(arc: str, origin: str, destination: str, flow: float, price: float) -> SolveRow:
    return SolveRow(arc, origin, destination, "PT+Bike", 0.0, flow, price, price, 0.0, None)


def artifact(key: str, step: StepName) -> Artifact:
    return Artifact(key, step, {}, (), f"artifacts/{key}", FAKE_FINGERPRINT.fingerprint, T0)


class Rig:
    """A sealed version of three slots over three candidate hub pairs, in memory."""

    def __init__(self) -> None:
        self.rig = MemoryBuilds()
        self.version = self.rig.pricing.create_draft(
            INSTANCE, None, new_draft_goals(None), DAY, None, T0
        ).id
        self.rig.pricing.seal(self.version, T0)
        self.rig.pair_constants.add(
            INSTANCE,
            [
                PairConstant("H1", "H2", 10, 5.0),
                PairConstant("H1", "H3", 10, 5.0),
                PairConstant("H2", "H3", 10, 5.0),
            ],
            "baseline-per-pair v1",
        )
        hubs = [HubRow(hub, f"Gare {hub}", 46.2, 6.1, None, (), (), ()) for hub in ("H1", "H2")]
        self.rig.read_model.ingest(IngestionBatch("hubs", StepName.HUBS, {}, hubs=hubs))
        self.rig.artifacts.add(artifact("hubs", StepName.HUBS))
        self.rig.artifacts.link(INSTANCE, StepName.HUBS, "hubs")
        self.use_case = ListHubPairSlotPrices(
            self.rig.pricing,
            self.rig.runs,
            self.rig.solves,
            self.rig.artifacts,
            self.rig.read_model,
            self.rig.pair_constants,
        )

    def slot(self, time: str) -> str:
        return f"{self.version}.{time}"

    def day_run(self, state: RunState = RunState.SUCCEEDED) -> None:
        self.rig.runs.add(
            make_run(
                "day",
                kind=RunKind.PRICING,
                subject_id=self.version,
                state=state,
                queued_at=later(1),
                started_at=None if state is RunState.QUEUED else later(2),
                steps=(),
            )
        )

    def priced(self, time: str, options: list[RouteOptionRow], rows: list[SolveRow]) -> None:
        key = f"instance-{time}"
        self.rig.read_model.ingest(
            IngestionBatch(key, StepName.TRAVELLERS_AND_BIKES, {}, route_options=options)
        )
        self.rig.artifacts.add(artifact(key, StepName.TRAVELLERS_AND_BIKES))
        self.rig.artifacts.link_slot(self.slot(time), StepName.TRAVELLERS_AND_BIKES, key)
        price_slot(self.rig, self.version, self.slot(time), rows=rows)


@pytest.fixture
def rig() -> Rig:
    return Rig()


def price(value: float | None) -> OptionalNumber:
    return OptionalNumber(value, "chf_per_bike_leg", "derived", "headline")


def test_each_pair_has_a_cell_per_slot_priced_with_no_bike_option_or_not_priced(rig: Rig) -> None:
    rig.day_run()
    # 08:00: H1 → H2 two options, rides 10·1 at 0.50 and 10·2 at 1.00: (5 + 20) / 30; H1 → H3
    # offered with no ride; H2 → H3 offers no PT + bike option. 09:00 is not priced.
    rig.priced(
        "0800",
        [option("a1", "H1", "H2"), option("a2", "H1", "H2", 2), option("a3", "H1", "H3")],
        [
            bike("a1", "H1", "H2", 10.0, 0.5),
            bike("a2", "H1", "H2", 10.0, 1.0),
            bike("a3", "H1", "H3", 0.0, 0.9),
        ],
    )
    rig.priced("1000", [option("b1", "H2", "H3")], [bike("b1", "H2", "H3", 4.0, 0.7)])

    found = rig.use_case.execute(rig.version)

    assert [item.time for item in found.slots] == list(TIMES)
    assert [(pair.origin, pair.destination) for pair in found.pairs] == [
        (HubRef("H1", "Gare H1"), HubRef("H2", "Gare H2")),
        (HubRef("H1", "Gare H1"), HubRef("H3", "H3")),
        (HubRef("H2", "Gare H2"), HubRef("H3", "H3")),
    ]
    first, second, third = found.pairs
    assert [(cell.state, cell.mean_bike_price) for cell in first.cells] == [
        ("priced", price(pytest.approx(25 / 30))),  # type: ignore[arg-type]
        ("not_priced", None),
        ("no_bike_option", None),
    ]
    assert [(cell.state, cell.mean_bike_price) for cell in second.cells] == [
        ("priced", price(None)),
        ("not_priced", None),
        ("no_bike_option", None),
    ]
    assert [(cell.state, cell.mean_bike_price) for cell in third.cells] == [
        ("no_bike_option", None),
        ("not_priced", None),
        ("priced", price(pytest.approx(0.7))),  # type: ignore[arg-type]
    ]
    assert [cell.slot_id for cell in third.cells] == [rig.slot(time) for time in TIMES]


def test_an_unknown_version_is_not_found(rig: Rig) -> None:
    with pytest.raises(PricingVersionNotFound):
        rig.use_case.execute("nope")


def test_a_draft_and_a_day_run_not_started_have_no_prices(rig: Rig) -> None:
    draft = rig.rig.pricing.create_draft(INSTANCE, None, new_draft_goals(None), DAY, None, T0)
    with pytest.raises(NoResult):
        rig.use_case.execute(draft.id)

    rig.day_run(RunState.QUEUED)
    with pytest.raises(NoResult):
        rig.use_case.execute(rig.version)
