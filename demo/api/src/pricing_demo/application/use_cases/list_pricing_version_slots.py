from dataclasses import dataclass

from pricing_demo.application.ports.pricing_versions import PricingVersions
from pricing_demo.domain.pricing_versions import PricingVersionNotFound, Slot, VersionState
from pricing_demo.domain.slot_states import MergedSlot, merged_slots


@dataclass(frozen=True)
class VersionSlots:
    """Each slot of a version with its state merged across its pricing runs, and the version's
    state."""

    slots: tuple[tuple[Slot, MergedSlot], ...]
    state: VersionState


class ListPricingVersionSlots:
    def __init__(self, pricing: PricingVersions) -> None:
        self._pricing = pricing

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
            tuple(zip(slots, merged, strict=True)), self._pricing.version_state(version_id)
        )
