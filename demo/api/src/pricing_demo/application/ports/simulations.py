from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import Literal, Protocol

from pricing_demo.domain.derived_result import SimulationSummary
from pricing_demo.domain.slot_summary import SlotSummary
from pricing_demo.domain.solve_verification import SimulationRows
from pricing_demo.domain.traveller_simulation import SimulationOutputs, SimulationRule

__all__ = ["SimulationSummary"]


@dataclass(frozen=True)
class StoredSimulation:
    """A simulation as it is stored, named by the key of what it read."""

    key: str
    instance_key: str
    outputs: SimulationOutputs
    scheme_kind: Literal["model_prices", "flat"]
    solve_key: str | None
    flat_price_kind: str | None
    flat_price_amount_chf: float | None
    pt_fare_chf: float
    car_parking_fee_chf: float
    demonstrator_version: str
    duration_s: float
    created_at: datetime
    adapter: Literal["domain", "package"] = "domain"
    package_fingerprint: str | None = None
    # The integrated bike + PT fare the simulation charged; None: the PT fare.
    pt_fare_intermodal_chf: float | None = None


@dataclass(frozen=True)
class SimulationLink:
    """A pricing version's simulation of one slot under one scheme and rule."""

    pricing_version_id: str
    slot_id: str
    price_scheme: str
    rule_id: str
    rule_version: int
    simulation_key: str
    created_at: datetime


@dataclass(frozen=True)
class LinkedSimulation:
    """A link with the parameters of the rule its simulation ran under."""

    pricing_version_id: str
    slot_id: str
    price_scheme: str
    rule_id: str
    rule_version: int
    rule_parameters: Mapping[str, float]
    simulation_key: str
    created_at: datetime


@dataclass(frozen=True)
class StoredSimulationRows:
    """What a stored simulation read and what it wrote: its rule, scheme, inputs and rows."""

    key: str
    rule: SimulationRule
    scheme_kind: Literal["model_prices", "flat"]
    instance_key: str
    solve_key: str | None
    flat_price_kind: str | None
    flat_price_amount_chf: float | None
    pt_fare_chf: float
    car_parking_fee_chf: float
    rows: SimulationRows
    pt_fare_intermodal_chf: float | None = None


class Simulations(Protocol):
    def is_stored(self, key: str) -> bool: ...

    def store(
        self,
        new: Sequence[StoredSimulation],
        links: Sequence[SimulationLink],
        *,
        summary: SlotSummary | None = None,
    ) -> None:
        """In one transaction: each simulation with its child rows (one stored under the key
        already is left as it is), then the links (a link of the same version, slot, scheme,
        rule id and rule version is replaced), then the slot summary when given (insert on
        conflict do nothing: a row of the same key is left as it is). Nothing is stored when
        any part fails."""
        ...

    def links_of(self, pricing_version_id: str) -> list[SimulationLink]:
        """The version's links, ordered by slot, scheme, rule id and rule version."""
        ...

    def linked_of(self, pricing_version_id: str) -> list[LinkedSimulation]:
        """The version's links in the order of `links_of`, each with the rule parameters of
        its simulation."""
        ...

    def summary_of(self, key: str) -> SimulationSummary | None:
        """What the stored simulation says about itself: its rule, its travellers, its bike
        rides and revenue, its empty and full stations."""
        ...

    def stored_of(self, key: str) -> StoredSimulationRows | None:
        """The stored simulation's rule, prices and child rows (read only); the order of the
        rows is the store's."""
        ...

    def remove_unlinked(self) -> int:
        """Remove every simulation no link names, with its child rows; returns how many."""
        ...
