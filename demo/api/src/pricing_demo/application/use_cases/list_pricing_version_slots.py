from dataclasses import dataclass
from typing import Literal

from pricing_demo.application.ports.pricing_versions import PricingVersions
from pricing_demo.application.ports.solves import Solves
from pricing_demo.domain.derived_result import DERIVATION_VERSION
from pricing_demo.domain.pricing_versions import PricingVersionNotFound, Slot, VersionState
from pricing_demo.domain.slot_states import MergedSlot, merged_slots

MEAN_BIKE_PRICE = "mean_bike_price"


@dataclass(frozen=True)
class SlotMeanBikePrice:
    """A priced slot's mean bike price from its result summary at the current derivation
    version; `value` None when the slot's result has no bike ride."""

    value: float | None
    unit: str = "chf_per_bike_leg"
    source: Literal["derived"] = "derived"


@dataclass(frozen=True)
class VersionSlots:
    """Each slot of a version with its state merged across its pricing runs, and the version's
    state. `mean_bike_prices` follows `slots`: None for a slot not priced or whose solve has no
    summary at the current derivation version."""

    slots: tuple[tuple[Slot, MergedSlot], ...]
    state: VersionState
    mean_bike_prices: tuple[SlotMeanBikePrice | None, ...]


class ListPricingVersionSlots:
    def __init__(self, pricing: PricingVersions, solves: Solves | None = None) -> None:
        self._pricing = pricing
        self._solves = solves

    def execute(self, version_id: str) -> VersionSlots:
        if self._pricing.get(version_id) is None:
            raise PricingVersionNotFound(version_id)
        slots = self._pricing.slots_of(version_id)
        merged = merged_slots(
            [item.id for item in slots],
            self._pricing.pricing_runs(version_id),
            self._pricing.priced_slots(version_id),
        )
        return VersionSlots(
            tuple(zip(slots, merged, strict=True)),
            self._pricing.version_state(version_id),
            tuple(
                self._mean_bike_price(version_id, slot.id) if state.priced else None
                for slot, state in zip(slots, merged, strict=True)
            ),
        )

    def _mean_bike_price(self, version_id: str, slot_id: str) -> SlotMeanBikePrice | None:
        if self._solves is None:
            return None
        key = self._solves.solve_key_of(version_id, slot_id)
        summary = None if key is None else self._solves.summary_of(key, DERIVATION_VERSION)
        if summary is None:
            return None
        found = summary.numbers.numbers.get(MEAN_BIKE_PRICE)
        return SlotMeanBikePrice(None if found is None else float(found.value))
