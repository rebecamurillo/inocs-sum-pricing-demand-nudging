import threading
from collections.abc import Collection

from pricing_demo.domain.slot_summary import SlotSummary


class InMemorySlotSummaries:
    """The slot summaries in a dict guarded by a lock; passes the same contract suite as the
    PostgreSQL adapter. `InMemorySimulations` writes through it under its own lock."""

    def __init__(self) -> None:
        self._rows: dict[tuple[str, int, str, int], SlotSummary] = {}
        self._lock = threading.Lock()

    def put(self, row: SlotSummary) -> None:
        with self._lock:
            self._rows.setdefault(row.key, row)

    def current(
        self, slot_ids: Collection[str], derivation_version: int, rule_id: str, rule_version: int
    ) -> dict[str, SlotSummary]:
        wanted = set(slot_ids)
        with self._lock:
            return {
                row.slot_id: row
                for key, row in self._rows.items()
                if row.slot_id in wanted and key[1:] == (derivation_version, rule_id, rule_version)
            }

    # What a test reads and what the deletion of a version does; the port has no such methods.
    def all(self) -> list[SlotSummary]:
        with self._lock:
            return sorted(self._rows.values(), key=lambda row: row.key)

    def drop_slots(self, slot_ids: Collection[str]) -> None:
        wanted = set(slot_ids)
        with self._lock:
            for key in [key for key in self._rows if key[0] in wanted]:
                del self._rows[key]
