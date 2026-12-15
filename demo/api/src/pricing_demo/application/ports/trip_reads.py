from collections.abc import Collection, Mapping, Sequence
from dataclasses import dataclass
from typing import Protocol

from pricing_demo.domain.read_model import HubRow, RouteFailure, RouteOptionRow, StationRow


@dataclass(frozen=True)
class TripArea:
    """What a trip quote needs to know of an instance version: its circle, its minimum trip
    distance, its stations and hubs, the hub each station belongs to, and whether its data set
    has bus shapes. A slot's hub pairs, options and failures are read per slot."""

    centre: tuple[float, float]
    radius_m: float
    min_od_distance_m: float
    stations: Sequence[StationRow]
    hubs: Sequence[HubRow]
    station_hubs: Mapping[str, str]
    bus_shapes: bool


class TripReads(Protocol):
    """The stored data behind the traveller view: PostgreSQL only, never the trip planner. A
    slot's routes and instance are read only through its `slot_steps` rows."""

    def area(self, instance_version_id: str) -> TripArea | None:
        """The instance version's own data, from its `area` and `hubs` links; None when the
        version does not exist or lacks either link."""
        ...

    def slot_hub_pairs(self, slot_id: str) -> frozenset[tuple[str, str]]:
        """The hub pairs of the slot's `travellers_and_bikes` artefact; empty without one."""
        ...

    def pair_options(
        self, slot_id: str, origin_hub: str, destination_hub: str
    ) -> list[RouteOptionRow]:
        """The options of the hub pair in the slot's `travellers_and_bikes` artefact, ordered
        by arc id; empty without one."""
        ...

    def pair_options_by_slot(
        self, slot_ids: Collection[str], origin_hub: str, destination_hub: str
    ) -> Mapping[str, list[RouteOptionRow]]:
        """By slot id, the options of the hub pair in each slot's `travellers_and_bikes`
        artefact (through `slot_steps`), ordered by arc id; a slot without one, or without an
        option of the pair, is absent. A fixed number of reads, whatever the slot count."""
        ...

    def pair_failures(
        self, slot_id: str, origin_hub: str, destination_hub: str
    ) -> list[RouteFailure]:
        """The failed queries of the pair recorded by the step that produced the slot's
        `routes` artefact (that step may belong to another version's run, the slot having kept
        it); empty when the slot has no `routes` row, the artefact no run, or the run is gone."""
        ...
