"""The start stock of a slot under its version's stock rule and stock scale
(`domain/start_stock.py`), for the solve, both simulations and the slot summary alike.

The slot's stations are those of its own instance, through its `slot_steps` row (never by
time, X-2). Under `chained-stock` the previous slot is the one before it in the version's slot
order, and its end stock is that of its simulation of the same scheme, linked under the rule
the caller names: the solve and the `model_prices` simulation read the `model_prices` chain,
the `flat` simulation the `flat` chain.
"""

from dataclasses import dataclass
from typing import Literal

from pricing_demo.application.ports.artifacts import Artifacts
from pricing_demo.application.ports.pricing_versions import PricingVersions
from pricing_demo.application.ports.read_model import ReadModel
from pricing_demo.application.ports.simulations import Simulations
from pricing_demo.domain.pricing_versions import CHAINED, PricingVersion
from pricing_demo.domain.read_model import StationBikesRow
from pricing_demo.domain.runs import StepName
from pricing_demo.domain.start_stock import (
    CHAINED_STOCK_RULE,
    MORE_BIKES_RULE,
    StartStock,
    chained,
    more_bikes,
)

Scheme = Literal["model_prices", "flat"]


@dataclass(frozen=True)
class PreviousSlotMissing:
    """A slot of a `chained-stock` version whose previous slot has no readable end stock under
    the scheme and rule asked for: it has no start stock and fails `previous_slot_missing`."""

    slot_id: str
    previous_slot_id: str


class SlotInstanceMissing(ValueError):
    """The slot has no stored instance: its stations are not known."""


class StartStocks:
    def __init__(
        self,
        pricing_versions: PricingVersions,
        artifacts: Artifacts,
        read_model: ReadModel,
        simulations: Simulations,
    ) -> None:
        self._pricing_versions = pricing_versions
        self._artifacts = artifacts
        self._read_model = read_model
        self._simulations = simulations

    def of(
        self,
        version: PricingVersion,
        slot_id: str,
        scheme: Scheme,
        rule_id: str,
        rule_version: int,
    ) -> StartStock | PreviousSlotMissing | None:
        """The slot's start stock; None for a `seeded` version at scale 1 (the instance's own
        stock, keys as before stock rules existed). Raises `SlotInstanceMissing` when the
        slot's stations are needed and it has no stored instance."""
        scale = float(version.stock_scale)
        if version.stock_rule != CHAINED:
            if scale == 1:
                return None
            return more_bikes(self._stations(slot_id), scale)
        slot_ids = list(self._pricing_versions.slot_ids(version.id))
        position = slot_ids.index(slot_id)
        stations = self._stations(slot_id)
        if position == 0:
            # Every key of a chained version carries the rule id, its first slot's too.
            rules = (CHAINED_STOCK_RULE,) if scale == 1 else (CHAINED_STOCK_RULE, MORE_BIKES_RULE)
            return more_bikes(stations, scale, rules=rules)
        previous = slot_ids[position - 1]
        link = next(
            (
                item
                for item in self._simulations.links_of(version.id)
                if item.slot_id == previous
                and item.price_scheme == scheme
                and (item.rule_id, item.rule_version) == (rule_id, rule_version)
            ),
            None,
        )
        if link is None:
            return PreviousSlotMissing(slot_id, previous)
        stored = self._simulations.stored_of(link.simulation_key)
        if stored is None:
            return PreviousSlotMissing(slot_id, previous)
        return chained(stations, {row.station_id: row.bikes_end for row in stored.rows.stations})

    def _stations(self, slot_id: str) -> list[StationBikesRow]:
        instance_key = self._artifacts.links_of_slot(slot_id).get(StepName.TRAVELLERS_AND_BIKES)
        if instance_key is None:
            raise SlotInstanceMissing(f"the slot {slot_id} has no stored instance")
        return self._read_model.station_bikes(instance_key)
