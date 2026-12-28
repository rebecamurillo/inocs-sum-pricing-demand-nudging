"""`StartStocks` and the steps around it at the edges of the chain (story p1-3): a previous slot
linked under another rule or with no readable simulation, a slot with no instance, a worker
built without the start stock rule, and a simulation or summary of a chained slot whose previous
slot has no end stock under the current rule."""

import threading
from pathlib import Path

import pytest

from pricing_demo.application.ports.simulations import SimulationLink, StoredSimulationRows
from pricing_demo.application.slot_summary_inputs import SlotInputsMissing, SlotSummaryInputs
from pricing_demo.application.start_stocks import (
    PreviousSlotMissing,
    SlotInstanceMissing,
    StartStocks,
)
from pricing_demo.application.use_cases.run_pricing_step import (
    NO_START_STOCK_REASON,
    PricingModelStepExecutor,
)
from pricing_demo.domain.failure_codes import PREVIOUS_SLOT_MISSING
from pricing_demo.domain.pricing_versions import PricingVersion
from pricing_demo.domain.run_recovery import STAGE_ERROR
from pricing_demo.domain.runs import StepName, StepState
from pricing_demo.domain.start_stock import CHAINED_STOCK_RULE, StartStock
from pricing_demo.domain.system_status import ComponentName
from pricing_demo.infrastructure.fakes.component_probe import FakeProbe
from pricing_demo.infrastructure.fakes.simulations import InMemorySimulations
from pricing_demo.infrastructure.fakes.tipping_prices import FakeTippingPrices
from tests.support.runs import T0
from tests.unit.application.test_chained_stock import ChainRig, ShiftRule


class Unreadable(InMemorySimulations):
    """Links as stored, and no simulation readable behind them."""

    def __init__(self, inner: InMemorySimulations) -> None:
        self._inner = inner

    def links_of(self, pricing_version_id: str) -> list[SimulationLink]:
        return self._inner.links_of(pricing_version_id)

    def stored_of(self, key: str) -> StoredSimulationRows | None:
        return None


@pytest.fixture
def rig(tmp_path: Path) -> ChainRig:
    return ChainRig(tmp_path, ShiftRule())


def chained_day(rig: ChainRig) -> PricingVersion:
    version_id = rig.day_version("chained-stock")
    rig.run_day(version_id)
    version = rig.rig.pricing.get(version_id)
    assert version is not None
    return version


def stocks(rig: ChainRig, simulations: InMemorySimulations | None = None) -> StartStocks:
    base = rig.rig
    return StartStocks(
        base.pricing, base.artifacts, base.read_model, simulations or base.simulations
    )


def test_a_previous_slot_under_another_rule_or_unreadable_has_no_end_stock(rig: ChainRig) -> None:
    version = chained_day(rig)
    second = f"{version.id}.0900"

    found = stocks(rig).of(version, second, "flat", "shift-test", 1)
    assert isinstance(found, StartStock)
    assert found.rules == (CHAINED_STOCK_RULE,)
    assert stocks(rig).of(version, second, "flat", "shift-test", 2) == PreviousSlotMissing(
        second, f"{version.id}.0800"
    )
    assert stocks(rig).of(version, second, "flat", "other", 1) == PreviousSlotMissing(
        second, f"{version.id}.0800"
    )
    assert stocks(rig, Unreadable(rig.rig.simulations)).of(
        version, second, "model_prices", "shift-test", 1
    ) == PreviousSlotMissing(second, f"{version.id}.0800")


def test_a_slot_without_an_instance_has_no_stations(rig: ChainRig) -> None:
    version_id = rig.day_version("chained-stock", stock_scale=1.5)
    version = rig.rig.pricing.get(version_id)
    assert version is not None

    with pytest.raises(SlotInstanceMissing, match=f"{version_id}.0800"):
        stocks(rig).of(version, f"{version_id}.0800", "model_prices", "shift-test", 1)
    # A seeded version at scale 1 reads nothing: its slots have no start stock of their own.
    plain = rig.rig.pricing.get(rig.day_version())
    assert plain is not None
    assert stocks(rig).of(plain, f"{plain.id}.0800", "model_prices", "shift-test", 1) is None


def test_a_worker_without_the_start_stock_rule_runs_only_plain_seeded_versions(
    rig: ChainRig,
) -> None:
    base = rig.rig
    model = PricingModelStepExecutor(
        rig.solver,
        FakeProbe(ComponentName.SOLVER, rig.settings),
        rig.reports,
        "w-1",
        rig.files,
        base.artifacts,
        base.solves,
        base.pricing,
        base.runs,
        base.sources,
        base.clock,
        base.read_model,
        tipping_prices=FakeTippingPrices(),
    )
    rig.registry.register(StepName.PRICING_MODEL, model, model)
    plain = rig.day_version()
    scaled = rig.day_version(stock_scale=1.5)

    assert all(item.state is not StepState.FAILED for item in rig.run_day(plain).steps)
    failed = [item for item in rig.run_day(scaled).steps if item.state is StepState.FAILED]
    assert {(item.step, item.failure_code, item.reason) for item in failed} == {
        (StepName.PRICING_MODEL, STAGE_ERROR, NO_START_STOCK_REASON)
    }


def test_a_chained_slot_simulated_under_a_new_rule_before_its_previous_slot_fails(
    rig: ChainRig,
) -> None:
    version = chained_day(rig)
    run = rig.stored(rig.run_ids[version.id])
    later = ShiftRule(rule_version=2)
    simulation = rig.use_rule(later)
    second = next(
        item
        for item in run.steps
        if item.step is StepName.TRAVELLER_SIMULATION and item.slot == f"{version.id}.0900"
    )

    assert simulation.keep(run, second) is False
    outcome = simulation.execute(run, second, threading.Event())

    assert outcome.failure_code == PREVIOUS_SLOT_MISSING
    # The summary of that slot under the new rule has no start stock to count either.
    inputs = SlotSummaryInputs(
        rig.rig.artifacts,
        rig.rig.read_model,
        rig.rig.solves,
        rig.rig.route_failures,
        rig.rig.runs,
        stocks(rig),
    )
    model = rig.rig.simulations.summary_of(rig.simulation_key(version.id, "0900", "model_prices"))
    flat = rig.rig.simulations.summary_of(rig.simulation_key(version.id, "0900", "flat"))
    assert model is not None
    assert flat is not None
    with pytest.raises(SlotInputsMissing, match="no end stock"):
        inputs.summarise(
            version,
            f"{version.id}.0900",
            "shift-test",
            2,
            {"model_prices": model, "flat": flat},
            T0,
        )
