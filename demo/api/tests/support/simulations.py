"""Stored simulations for the tests: a version simulated under a rule, in memory."""

from collections.abc import Sequence
from datetime import datetime

from sqlalchemy import Engine

from pricing_demo.application.ports.simulations import SimulationLink, Simulations, StoredSimulation
from pricing_demo.domain.numbers import OptionalNumber
from pricing_demo.domain.slot_summary import SLOT_SUMMARY_DERIVATION_VERSION, SlotSummary
from pricing_demo.domain.traveller_simulation import (
    BalancedScore,
    FlatPrice,
    SimulationInstance,
)
from pricing_demo.infrastructure.persistence.simulations import PostgresSimulations
from pricing_demo.infrastructure.persistence.slot_summaries import PostgresSlotSummaries
from tests.support.runs import T0

SCHEMES = ("model_prices", "flat")


def simulation_key(version_id: str, scheme: str, rule: BalancedScore) -> str:
    """The key `simulate_under` stores a version's simulation of a scheme under."""
    return f"{version_id}/{scheme}/{rule.rule_version}/{sorted(rule.parameters.items())}"


def simulate_under(
    simulations: Simulations,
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
        key = simulation_key(version_id, scheme, rule)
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


def insert_day_simulations(
    engine: Engine, version_id: str, slot_ids: Sequence[str], rule: BalancedScore
) -> None:
    """Every slot of a stored version simulated under `rule` with both schemes (two stored
    simulations the slots share), and each slot's summary of the current derivation."""
    simulations = PostgresSimulations(engine)
    first, *others = slot_ids
    simulate_under(simulations, version_id, first, rule)
    for slot_id in others:
        simulations.store(
            [],
            [
                SimulationLink(
                    version_id,
                    slot_id,
                    scheme,
                    rule.rule_id,
                    rule.rule_version,
                    simulation_key(version_id, scheme, rule),
                    T0,
                )
                for scheme in SCHEMES
            ],
        )
    summaries = PostgresSlotSummaries(engine)
    for slot_id in slot_ids:
        summaries.put(summary_row(slot_id, rule.rule_version, rule_id=rule.rule_id))
