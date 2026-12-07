from collections.abc import Collection
from typing import Protocol

from pricing_demo.domain.slot_summary import SlotSummary


class SlotSummaries(Protocol):
    """The `slot_summaries` rows, keyed by slot, derivation version, rule id and rule version.
    A step 5b writes its row through `Simulations.store`, in the transaction of its links;
    `put` is the backfill's."""

    def put(self, row: SlotSummary) -> None:
        """Insert the row; a row whose key is stored already is left as it is."""
        ...

    def current(
        self, slot_ids: Collection[str], derivation_version: int, rule_id: str, rule_version: int
    ) -> dict[str, SlotSummary]:
        """The rows of those slots for that derivation and rule, by slot id; a slot with none
        is absent."""
        ...
