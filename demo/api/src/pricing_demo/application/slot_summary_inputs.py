"""Reads what a slot summary is computed from, for step 5b and for the backfill alike: the
slot's stored solve, its instance and routes through its `slot_steps` rows (never through the
instance version or the slot's time, X-2), the instance version's hubs, the failed queries
of the run step that produced its routes, and the slot's start stock under the `model_prices`
chain (`StartStocks`): its stations are counted at the stock the slot began with."""

from collections.abc import Mapping
from datetime import datetime

from pricing_demo.application.ports.artifacts import Artifacts
from pricing_demo.application.ports.read_model import ReadModel
from pricing_demo.application.ports.route_failures import RouteFailures
from pricing_demo.application.ports.run_queue import RunQueue
from pricing_demo.application.ports.simulations import SimulationSummary, StoredSimulation
from pricing_demo.application.ports.solves import Solves
from pricing_demo.application.start_stocks import PreviousSlotMissing, StartStocks
from pricing_demo.domain.pricing_versions import PricingVersion
from pricing_demo.domain.runs import StepName, routes_step_position
from pricing_demo.domain.slot_summary import SlotSummary, summarise_slot
from pricing_demo.domain.start_stock import with_start


class SlotInputsMissing(ValueError):
    """A slot whose stored inputs cannot be read: it gets no summary."""


def simulation_summary(simulation: StoredSimulation) -> SimulationSummary:
    """What `Simulations.summary_of` gives back for a simulation once it is stored, computed
    from the simulation in hand: step 5b's row is written in the transaction that stores it."""
    out = simulation.outputs
    return SimulationSummary(
        simulation.key,
        simulation.scheme_kind,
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
        simulation.created_at,
    )


class SlotSummaryInputs:
    def __init__(
        self,
        artifacts: Artifacts,
        read_model: ReadModel,
        solves: Solves,
        route_failures: RouteFailures,
        queue: RunQueue,
        start_stocks: StartStocks,
    ) -> None:
        self._artifacts = artifacts
        self._read_model = read_model
        self._solves = solves
        self._route_failures = route_failures
        self._queue = queue
        self._start_stocks = start_stocks

    def summarise(
        self,
        version: PricingVersion,
        slot_id: str,
        rule_id: str,
        rule_version: int,
        simulations: Mapping[str, SimulationSummary],
        created_at: datetime,
    ) -> SlotSummary:
        """The slot's summary under the rule of its two simulations (`model_prices`, `flat`).
        Raises `SlotInputsMissing` when a stored input is absent, and `ValueError` when one
        cannot be read (an offered option without stored bike legs)."""
        links = self._artifacts.links_of_slot(slot_id)
        instance_key = links.get(StepName.TRAVELLERS_AND_BIKES)
        if instance_key is None:
            raise SlotInputsMissing(f"the slot {slot_id} has no stored instance")
        hubs_key = self._artifacts.links_of(version.instance_version_id).get(StepName.HUBS)
        if hubs_key is None:
            raise SlotInputsMissing(
                f"the instance version {version.instance_version_id} has no hubs"
            )
        solve = self._solves.solve_of(version.id, slot_id)
        if solve is None:
            raise SlotInputsMissing(f"the slot {slot_id} has no stored solve")
        stock = self._start_stocks.of(version, slot_id, "model_prices", rule_id, rule_version)
        if isinstance(stock, PreviousSlotMissing):
            raise SlotInputsMissing(
                f"the slot {stock.previous_slot_id} before {slot_id} has no end stock"
            )
        return summarise_slot(
            slot_id=slot_id,
            rows=self._solves.rows(solve.key),
            options=self._read_model.route_options(instance_key),
            deltas=self._read_model.option_station_deltas(instance_key),
            station_bikes=with_start(self._read_model.station_bikes(instance_key), stock),
            hubs=self._read_model.hubs(hubs_key),
            hub_pairs=self._read_model.hub_pairs(instance_key),
            quality=solve.quality,
            model_simulation=simulations["model_prices"],
            flat_simulation=simulations["flat"],
            goals=version.goals,
            failed_queries=self._failed_queries(links.get(StepName.ROUTES)),
            rule_id=rule_id,
            rule_version=rule_version,
            created_at=created_at,
            bikes_added=0 if stock is None else stock.bikes_added,
            bikes_not_fitted=0 if stock is None else stock.bikes_not_fitted,
        )

    def _failed_queries(self, routes_key: str | None) -> int:
        """The failed queries of the run step that produced the slot's routes artefact, as the
        ingestion of its travellers step reads them; 0 when that run or step is gone."""
        artifact = None if routes_key is None else self._artifacts.get(routes_key)
        if artifact is None or artifact.run_id is None:
            return 0
        run = self._queue.get(artifact.run_id)
        if run is None:
            return 0
        moment = artifact.inputs.get("routing_moment")
        time = moment.get("time") if isinstance(moment, Mapping) else None
        position = routes_step_position(run, time)
        if position is None:
            return 0
        return len(self._route_failures.of_step(artifact.run_id, position))
