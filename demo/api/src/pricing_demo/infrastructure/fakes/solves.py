import threading
from collections.abc import Collection, Mapping, Sequence
from datetime import datetime

from pricing_demo.application.ports.artifacts import Artifact
from pricing_demo.application.ports.solves import (
    SlotPricedInputs,
    SolveRecord,
    SolveRef,
    StoredResultSummary,
)
from pricing_demo.domain.slot_states import SlotSimulation
from pricing_demo.domain.solves import Solve, SolveOd, SolveRow
from pricing_demo.domain.tipping_prices import TippingPrice
from pricing_demo.infrastructure.fakes.artifacts import InMemoryArtifacts
from pricing_demo.infrastructure.fakes.simulations import InMemorySimulations


def _simulation_order(item: SlotSimulation) -> tuple[str, str, int]:
    return (item.price_scheme, item.rule_id, item.rule_version)


def _tipping_order(item: TippingPrice) -> tuple[str, str, str]:
    return (item.origin_hub, item.destination_hub, item.arc_id)


class InMemorySolves:
    """The solves in dicts; passes the same contract suite as the PostgreSQL adapter. The
    artefacts are the ones the executors store in `InMemoryArtifacts`, which this one tells
    which keys a solve still references."""

    def __init__(self, artifacts: InMemoryArtifacts) -> None:
        self._artifacts = artifacts
        self._rows: dict[str, tuple[tuple[SolveRow, ...], tuple[SolveOd, ...]]] = {}
        self._versions: dict[tuple[str, str], SolveRecord] = {}
        self._summaries: dict[tuple[str, int], StoredResultSummary] = {}
        self._tipping: dict[str, tuple[TippingPrice, ...]] = {}
        self._lock = threading.Lock()
        self._simulations: InMemorySimulations | None = None
        artifacts.attach_solves(self)

    def read_links_from(self, simulations: InMemorySimulations) -> None:
        """The simulation links `priced_inputs_of` reads, as the PostgreSQL adapter reads
        their table in the same database. `FakePricingVersions` given both stores calls it."""
        self._simulations = simulations

    def is_stored(self, key: str) -> bool:
        with self._lock:
            return key in self._rows

    def store(
        self,
        artifact: Artifact,
        solve: Solve,
        pricing_version_id: str,
        slot_id: str,
        created_at: datetime,
        summary: StoredResultSummary | None = None,
        tipping_prices: Sequence[TippingPrice] = (),
    ) -> None:
        ids = [row.arc_id for row in solve.rows]
        if len(set(ids)) != len(ids):
            raise ValueError("A solve has one row per option.")
        self._artifacts.add(artifact)
        with self._lock:
            self._rows.setdefault(artifact.input_key, (tuple(solve.rows), tuple(solve.ods)))
            if summary is not None:
                self._summaries.setdefault((summary.solve_key, summary.derivation_version), summary)
            if tipping_prices and artifact.input_key not in self._tipping:
                self._tipping[artifact.input_key] = tuple(
                    sorted(tipping_prices, key=_tipping_order)
                )
            self._versions[(pricing_version_id, slot_id)] = SolveRecord(
                artifact.input_key, solve.quality, solve.provenance, created_at
            )

    def tipping_prices_of(self, key: str) -> tuple[TippingPrice, ...]:
        with self._lock:
            return self._tipping.get(key, ())

    def has_tipping_prices(self, key: str) -> bool:
        with self._lock:
            return key in self._tipping

    def store_summary(self, summary: StoredResultSummary) -> None:
        with self._lock:
            if summary.solve_key not in self._rows:
                raise KeyError(summary.solve_key)
            self._summaries.setdefault((summary.solve_key, summary.derivation_version), summary)

    def summary_of(self, key: str, derivation_version: int) -> StoredResultSummary | None:
        with self._lock:
            return self._summaries.get((key, derivation_version))

    def package_summary_of(self, key: str) -> Mapping[str, object] | None:
        with self._lock:
            for (stored_key, _), summary in sorted(self._summaries.items()):
                if stored_key == key and summary.package_summary is not None:
                    return summary.package_summary
        return None

    def link_stored(
        self, key: str, pricing_version_id: str, slot_id: str, created_at: datetime
    ) -> None:
        with self._lock:
            source = next((record for record in self._versions.values() if record.key == key), None)
            if source is None:
                raise KeyError(key)
            self._versions[(pricing_version_id, slot_id)] = SolveRecord(
                key, source.quality, source.provenance, created_at
            )

    def rows(self, key: str) -> list[SolveRow]:
        with self._lock:
            found = self._rows.get(key)
        return sorted(found[0], key=lambda row: row.arc_id) if found else []

    def solve_key_of(self, pricing_version_id: str, slot_id: str) -> str | None:
        record = self.solve_of(pricing_version_id, slot_id)
        return None if record is None else record.key

    def solve_of(self, pricing_version_id: str, slot_id: str) -> SolveRecord | None:
        with self._lock:
            return self._versions.get((pricing_version_id, slot_id))

    def priced_inputs_of(self, pricing_version_id: str) -> Mapping[str, SlotPricedInputs]:
        links = [] if self._simulations is None else self._simulations.links_of(pricing_version_id)
        with self._lock:
            solved = {
                slot_id: record.quality.sol_count > 0
                for (version_id, slot_id), record in self._versions.items()
                if version_id == pricing_version_id
            }
        return {
            slot_id: SlotPricedInputs(
                has_solution,
                tuple(
                    sorted(
                        (
                            SlotSimulation(item.price_scheme, item.rule_id, item.rule_version)
                            for item in links
                            if item.slot_id == slot_id
                        ),
                        key=_simulation_order,
                    )
                ),
            )
            for slot_id, has_solution in solved.items()
        }

    def pair_rows_by_slot(
        self, pricing_version_id: str, origin_hub: str, destination_hub: str
    ) -> Mapping[str, list[SolveRow]]:
        with self._lock:
            keys = {
                slot_id: record.key
                for (version_id, slot_id), record in self._versions.items()
                if version_id == pricing_version_id
            }
            stored = {key: self._rows[key][0] for key in set(keys.values()) if key in self._rows}
        found: dict[str, list[SolveRow]] = {}
        for slot_id in sorted(keys):
            rows = sorted(
                (
                    row
                    for row in stored.get(keys[slot_id], ())
                    if (row.origin_hub, row.destination_hub) == (origin_hub, destination_hub)
                ),
                key=lambda row: row.arc_id,
            )
            if rows:
                found[slot_id] = rows
        return found

    def find(self, solve: str) -> SolveRef | None:
        with self._lock:
            for (version_id, slot_id), record in self._versions.items():
                # A solve's id is its slot's.
                if slot_id == solve:
                    return SolveRef(solve, version_id, slot_id, record.key)
        return None

    # What the artefacts' collection and the deletion of a version do; the port has no such
    # methods.
    def referenced_keys(self) -> set[str]:
        with self._lock:
            return {record.key for record in self._versions.values()}

    def drop_key(self, key: str) -> None:
        with self._lock:
            self._rows.pop(key, None)
            self._tipping.pop(key, None)
            for item in [item for item in self._summaries if item[0] == key]:
                del self._summaries[item]

    def drop_version(self, version_ids: Collection[str]) -> None:
        with self._lock:
            for version_slot in [item for item in self._versions if item[0] in version_ids]:
                del self._versions[version_slot]
