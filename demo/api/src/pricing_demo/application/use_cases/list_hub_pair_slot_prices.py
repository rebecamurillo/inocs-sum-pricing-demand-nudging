from dataclasses import dataclass
from typing import Literal

from pricing_demo.application.day_guard import ensure_day_started, stored_version
from pricing_demo.application.ports.artifacts import Artifacts
from pricing_demo.application.ports.pair_constants import PairConstantsStore
from pricing_demo.application.ports.pricing_versions import PricingVersions
from pricing_demo.application.ports.read_model import ReadModel
from pricing_demo.application.ports.run_repository import RunRepository
from pricing_demo.application.ports.solves import Solves
from pricing_demo.domain.derived_result import derived_pair_bike_rides, offered_rides
from pricing_demo.domain.numbers import OptionalNumber
from pricing_demo.domain.pricing_versions import Slot
from pricing_demo.domain.runs import StepName
from pricing_demo.domain.slot_states import is_priced

CellState = Literal["priced", "no_bike_option", "not_priced"]
Pair = tuple[str, str]


@dataclass(frozen=True)
class HubRef:
    id: str
    name: str


@dataclass(frozen=True)
class PairCell:
    slot_id: str
    state: CellState
    # The pair's mean bike price at a `priced` cell, null over no ride; None in the others.
    mean_bike_price: OptionalNumber | None


@dataclass(frozen=True)
class PairSlotPrices:
    origin: HubRef
    destination: HubRef
    cells: tuple[PairCell, ...]


@dataclass(frozen=True)
class HubPairSlotPrices:
    slots: tuple[Slot, ...]
    pairs: tuple[PairSlotPrices, ...]


@dataclass(frozen=True)
class _PricedSlot:
    offered: frozenset[Pair]
    means: dict[Pair, float | None]


class ListHubPairSlotPrices:
    """The mean bike price of every candidate hub pair at every slot of a version whose day run
    has started (ARCHITECTURE.md § 6.1): from each priced slot's solve rows and route options,
    the per-pair mean of `derived_result.py`."""

    def __init__(
        self,
        pricing_versions: PricingVersions,
        runs: RunRepository,
        solves: Solves,
        artifacts: Artifacts,
        read_model: ReadModel,
        pair_constants: PairConstantsStore,
    ) -> None:
        self._pricing_versions = pricing_versions
        self._runs = runs
        self._solves = solves
        self._artifacts = artifacts
        self._read_model = read_model
        self._pair_constants = pair_constants

    def execute(self, version_id: str) -> HubPairSlotPrices:
        version = stored_version(self._pricing_versions, version_id)
        ensure_day_started(version, self._runs.runs_of_pricing_version(version_id))
        slots = tuple(self._pricing_versions.slots_of(version_id))
        inputs = self._solves.priced_inputs_of(version_id)
        priced = {
            slot.id: self._priced_slot(version_id, slot.id)
            for slot in slots
            if slot.id in inputs
            and is_priced(inputs[slot.id].has_solution, inputs[slot.id].simulations)
        }
        hubs_key = self._artifacts.links_of(version.instance_version_id).get(StepName.HUBS)
        names = (
            {}
            if hubs_key is None
            else {hub.hub_id: hub.label for hub in self._read_model.hubs(hubs_key)}
        )

        def hub(hub_id: str) -> HubRef:
            return HubRef(hub_id, names.get(hub_id, hub_id))

        pairs = tuple(
            PairSlotPrices(
                hub(item.origin),
                hub(item.destination),
                tuple(
                    _cell(slot.id, priced.get(slot.id), (item.origin, item.destination))
                    for slot in slots
                ),
            )
            for item in self._pair_constants.of_version(version.instance_version_id)
        )
        return HubPairSlotPrices(slots, pairs)

    def _priced_slot(self, version_id: str, slot_id: str) -> _PricedSlot:
        record = self._solves.solve_of(version_id, slot_id)
        rows = [] if record is None else self._solves.rows(record.key)
        key = self._artifacts.links_of_slot(slot_id).get(StepName.TRAVELLERS_AND_BIKES)
        options = [] if key is None else self._read_model.route_options(key)
        rides = offered_rides(rows, options)
        means = {pair: mean for pair, (_, mean) in derived_pair_bike_rides(rides).items()}
        return _PricedSlot(
            frozenset((item.origin_hub, item.destination_hub) for item in rides), means
        )


def _cell(slot_id: str, priced: _PricedSlot | None, pair: Pair) -> PairCell:
    if priced is None:
        return PairCell(slot_id, "not_priced", None)
    if pair not in priced.offered:
        return PairCell(slot_id, "no_bike_option", None)
    return PairCell(
        slot_id,
        "priced",
        # An offered pair with no ride has no mean: null, never 0.
        OptionalNumber(priced.means.get(pair), "chf_per_bike_leg", "derived", "headline"),
    )
