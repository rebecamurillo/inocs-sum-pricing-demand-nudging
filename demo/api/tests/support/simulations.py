"""Stored simulations for the tests: a version simulated under a rule, in memory."""

from datetime import datetime

from pricing_demo.application.ports.simulations import SimulationLink, StoredSimulation
from pricing_demo.domain.numbers import OptionalNumber
from pricing_demo.domain.slot_summary import SLOT_SUMMARY_DERIVATION_VERSION, SlotSummary
from pricing_demo.domain.traveller_simulation import (
    BalancedScore,
    FlatPrice,
    SimulationInstance,
)
from pricing_demo.infrastructure.fakes.simulations import InMemorySimulations
from tests.support.runs import T0

SCHEMES = ("model_prices", "flat")


def simulate_under(
    simulations: InMemorySimulations,
    version_id: str,
    slot_id: str,
    rule: BalancedScore,
    schemes: tuple[str, ...] = SCHEMES,
    created_at: datetime = T0,
) -> None:
    """Store a simulation of each scheme named, under `rule`, and link it to the version."""
    outputs = rule.simulate(SimulationInstance((), (), (), ()), FlatPrice(1.0, 2.0, 2.8))
    new, links = [], []
    for scheme in schemes:
        key = f"{version_id}/{scheme}/{rule.rule_version}/{sorted(rule.parameters.items())}"
        new.append(
            StoredSimulation(
                key=key,
                instance_key="i",
                outputs=outputs,
                scheme_kind=scheme,  # type: ignore[arg-type]
                solve_key=None,
                flat_price_kind="per_ride",
                flat_price_amount_chf=1.0,
                pt_fare_chf=2.0,
                car_parking_fee_chf=2.8,
                demonstrator_version="0.1.0",
                duration_s=0.0,
                created_at=created_at,
            )
        )
        links.append(
            SimulationLink(
                version_id, slot_id, scheme, rule.rule_id, rule.rule_version, key, created_at
            )
        )
    simulations.store(new, links)


def summary_row(
    slot_id: str,
    rule_version: int = 1,
    *,
    mean: float | None = 0.75,
    created_at: datetime = T0,
    rule_id: str = "balanced-score",
) -> SlotSummary:
    """A small slot summary row of the current derivation: a mean bike price and nothing
    offered, enough for a store to keep and give back."""
    return SlotSummary(
        slot_id,
        SLOT_SUMMARY_DERIVATION_VERSION,
        rule_id,
        rule_version,
        {"mean_bike_price": OptionalNumber(mean, "chf_per_bike_leg", "derived", "headline")},
        None,
        None,
        (),
        "OPTIMAL",
        created_at,
    )
