import threading
from collections.abc import Collection, Sequence

from pricing_demo.application.ports.simulations import (
    LinkedSimulation,
    SimulationLink,
    SimulationSummary,
    StoredSimulation,
    StoredSimulationRows,
)
from pricing_demo.domain.slot_summary import SlotSummary
from pricing_demo.domain.solve_verification import simulation_rows
from pricing_demo.domain.traveller_simulation import SimulationRule
from pricing_demo.infrastructure.fakes.slot_summaries import InMemorySlotSummaries


def _slot(link: SimulationLink) -> tuple[str, str, str, str, int]:
    return (
        link.pricing_version_id,
        link.slot_id,
        link.price_scheme,
        link.rule_id,
        link.rule_version,
    )


class InMemorySimulations:
    """The simulations and the links in dicts; passes the same contract suite as the
    PostgreSQL adapter. One lock guards both: the worker's executor runs in a thread of its
    own. Given `summaries`, a store writes its slot summary there, under the same lock; built
    without, it keeps none."""

    def __init__(self, *, summaries: InMemorySlotSummaries | None = None) -> None:
        self._simulations: dict[str, StoredSimulation] = {}
        self._links: dict[tuple[str, str, str, str, int], SimulationLink] = {}
        self._lock = threading.Lock()
        self._summaries = summaries

    def is_stored(self, key: str) -> bool:
        with self._lock:
            return key in self._simulations

    def store(
        self,
        new: Sequence[StoredSimulation],
        links: Sequence[SimulationLink],
        *,
        summary: SlotSummary | None = None,
    ) -> None:
        with self._lock:
            known = {*self._simulations, *(item.key for item in new)}
            missing = [link.simulation_key for link in links if link.simulation_key not in known]
            if missing:
                raise KeyError(missing[0])
            for simulation in new:
                self._simulations.setdefault(simulation.key, simulation)
            for link in links:
                self._links[_slot(link)] = link
            if summary is not None and self._summaries is not None:
                self._summaries.put(summary)

    def links_of(self, pricing_version_id: str) -> list[SimulationLink]:
        with self._lock:
            found = [
                item
                for item in self._links.values()
                if item.pricing_version_id == pricing_version_id
            ]
        return sorted(
            found,
            key=lambda item: (item.slot_id, item.price_scheme, item.rule_id, item.rule_version),
        )

    def linked_of(self, pricing_version_id: str) -> list[LinkedSimulation]:
        found = self.links_of(pricing_version_id)
        with self._lock:
            return [
                LinkedSimulation(
                    item.pricing_version_id,
                    item.slot_id,
                    item.price_scheme,
                    item.rule_id,
                    item.rule_version,
                    dict(self._simulations[item.simulation_key].outputs.parameters),
                    item.simulation_key,
                    item.created_at,
                )
                for item in found
            ]

    def summary_of(self, key: str) -> SimulationSummary | None:
        with self._lock:
            found = self._simulations.get(key)
        if found is None:
            return None
        out = found.outputs
        return SimulationSummary(
            key,
            found.scheme_kind,
            out.rule_id,
            out.rule_version,
            dict(out.parameters),
            sum(out.travellers_per_mode.values()) + out.unserved,
            {str(mode): count for mode, count in out.travellers_per_mode.items()},
            out.displaced,
            out.unserved,
            out.bike_rides,
            out.bike_revenue_chf,
            len(out.stations_empty),
            len(out.stations_full),
            found.created_at,
        )

    def stored_of(self, key: str) -> StoredSimulationRows | None:
        with self._lock:
            found = self._simulations.get(key)
        if found is None:
            return None
        out = found.outputs
        return StoredSimulationRows(
            key,
            SimulationRule(out.rule_id, out.rule_version, out.parameters),
            found.scheme_kind,
            found.instance_key,
            found.solve_key,
            found.flat_price_kind,
            found.flat_price_amount_chf,
            found.pt_fare_chf,
            found.car_parking_fee_chf,
            simulation_rows(out),
            pt_fare_intermodal_chf=found.pt_fare_intermodal_chf,
        )

    def remove_unlinked(self) -> int:
        with self._lock:
            linked = {item.simulation_key for item in self._links.values()}
            unlinked = [key for key in self._simulations if key not in linked]
            for key in unlinked:
                del self._simulations[key]
            return len(unlinked)

    # What a test reads and what the deletion of a version does; the port has no such methods.
    def get(self, key: str) -> StoredSimulation | None:
        with self._lock:
            return self._simulations.get(key)

    def drop_version(self, version_ids: Collection[str]) -> None:
        with self._lock:
            for slot in [item for item in self._links if item[0] in version_ids]:
                del self._links[slot]
