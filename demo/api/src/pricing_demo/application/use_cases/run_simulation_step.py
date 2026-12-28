import logging
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from pricing_demo.application.ports.artifacts import Artifacts
from pricing_demo.application.ports.clock import Clock
from pricing_demo.application.ports.pricing_versions import PricingVersions
from pricing_demo.application.ports.read_model import ReadModel
from pricing_demo.application.ports.route_failures import RouteFailures
from pricing_demo.application.ports.run_queue import RunQueue
from pricing_demo.application.ports.simulations import (
    SimulationLink,
    Simulations,
    SimulationSummary,
    StoredSimulation,
)
from pricing_demo.application.ports.solves import Solves
from pricing_demo.application.ports.step_executor import StepOutcome, StopSignal
from pricing_demo.application.ports.traveller_simulation import TravellerSimulation
from pricing_demo.application.run_step_writes import write_kept
from pricing_demo.application.slot_summary_inputs import SlotSummaryInputs, simulation_summary
from pricing_demo.application.start_stocks import (
    PreviousSlotMissing,
    Scheme,
    StartStocks,
)
from pricing_demo.domain.failure_codes import (
    PREVIOUS_SLOT_MISSING,
    SIMULATION_CHECK_FAILED,
    failure_reason,
)
from pricing_demo.domain.pricing_keys import KEPT_SIMULATION_REASON, simulation_key
from pricing_demo.domain.pricing_versions import PricingVersion, PricingVersionNotFound
from pricing_demo.domain.run_recovery import STAGE_ERROR
from pricing_demo.domain.runs import Run, RunStep, StepName
from pricing_demo.domain.simulation_inputs import simulation_instance_from
from pricing_demo.domain.slot_summary import SlotSummary
from pricing_demo.domain.solves import model_bike_prices
from pricing_demo.domain.start_stock import StartStock, with_start
from pricing_demo.domain.traveller_simulation import (
    FlatPrice,
    ModelPrices,
    PriceScheme,
    SimulationCheckFailed,
)

logger = logging.getLogger(__name__)

NO_INSTANCE_REASON = "the instance version has no stored build"
NO_SOLVE_REASON = "the pricing model's solve of this version is not stored"
SCHEMES: tuple[Scheme, ...] = ("model_prices", "flat")


@dataclass(frozen=True)
class _Context:
    rule: TravellerSimulation  # read once per keep or execute: keys, outputs and links agree
    version: PricingVersion
    slot_id: str
    instance_key: str
    solve_key: str
    keys: dict[str, str]  # the simulation key of each scheme
    # The start stock of each scheme (`domain/start_stock.py`); None for a seeded version at
    # scale 1.
    stocks: dict[str, StartStock | None]


class TravellerSimulationStepExecutor:
    """Runs and keeps the traveller simulation step of a pricing run (`StepExecutor` and
    `StepKeeper`): the rule simulates the slot's travellers twice, with the model's prices
    and with the flat price, and the two simulations are stored with their links.

    A simulation stored under the same key (the same instance, rule, prices and solve) is
    reused, so versions of one instance with the same flat price share one flat simulation.
    The keys are those of version 2 of `simulation_inputs`: the slot's instance key, no
    period. A slot whose two schemes are already linked under the current rule (its id,
    version and parameters) is kept with those links as they are: a migrated version's links
    keep their version 1 keys, never re-keyed, so it finds its stored simulations again.

    The rule is read from a callable, once per `keep` and once per `execute`, so a rule the
    worker's composition root changes simulates a stored version again under new keys and links
    beside the old ones.

    Each store of the links also writes the slot's summary under the rule of its simulations
    (`domain/slot_summary.py`), in the same transaction: a slot is never linked without it.

    Each scheme simulates from the slot's start stock under the version's stock rule and scale
    (`StartStocks`): under `chained-stock` the `model_prices` simulation starts from the end
    stock of the previous slot's `model_prices` simulation (as the solve does) and the `flat`
    one from the previous slot's `flat` end stock; the stock is in each key. A chained slot
    whose previous slot left no end stock fails `previous_slot_missing`.
    """

    def __init__(
        self,
        rule: Callable[[], TravellerSimulation],
        pricing_versions: PricingVersions,
        artifacts: Artifacts,
        solves: Solves,
        simulations: Simulations,
        read_model: ReadModel,
        route_failures: RouteFailures,
        queue: RunQueue,
        clock: Clock,
        demonstrator_version: str,
    ) -> None:
        self._rule = rule
        self._pricing_versions = pricing_versions
        self._artifacts = artifacts
        self._solves = solves
        self._simulations = simulations
        self._read_model = read_model
        self._queue = queue
        self._clock = clock
        self._start_stocks = StartStocks(pricing_versions, artifacts, read_model, simulations)
        self._inputs = SlotSummaryInputs(
            artifacts, read_model, solves, route_failures, queue, self._start_stocks
        )
        self._demonstrator_version = demonstrator_version

    def keep(self, run: Run, step: RunStep) -> bool:
        context = self._context(run, step)
        if not isinstance(context, _Context):
            return False
        current = self._linked_under_rule(context)
        if current is not None:
            keys = {item.price_scheme: item.simulation_key for item in current}
            row = self._kept_summary(run, context, keys)
            if row is None:
                return False
            self._simulations.store([], current, summary=row)
            write_kept(self._queue, run.id, step, KEPT_SIMULATION_REASON, {})
            return True
        if not all(self._simulations.is_stored(key) for key in context.keys.values()):
            return False
        row = self._kept_summary(run, context, context.keys)
        if row is None:
            return False
        self._simulations.store([], self._links(context), summary=row)
        write_kept(self._queue, run.id, step, KEPT_SIMULATION_REASON, {})
        return True

    def _kept_summary(
        self, run: Run, context: _Context, keys: dict[str, str]
    ) -> SlotSummary | None:
        """The summary of a slot kept with stored simulations; None when it cannot be
        computed, so `execute` runs and fails the step with the reason."""
        try:
            found: dict[str, SimulationSummary] = {}
            for name in SCHEMES:
                summary = self._simulations.summary_of(keys[name])
                if summary is None:
                    return None
                found[name] = summary
            return self._summary(context, found)
        except Exception:
            logger.exception("The slot summary of run %s could not be computed", run.id)
            return None

    def _summary(self, context: _Context, simulations: dict[str, SimulationSummary]) -> SlotSummary:
        return self._inputs.summarise(
            context.version,
            context.slot_id,
            context.rule.rule_id,
            context.rule.rule_version,
            simulations,
            self._clock.now(),
        )

    def execute(self, run: Run, step: RunStep, stop: StopSignal) -> StepOutcome:
        context = self._context(run, step)
        if isinstance(context, PreviousSlotMissing):
            return StepOutcome.failed(PREVIOUS_SLOT_MISSING, failure_reason(PREVIOUS_SLOT_MISSING))
        if isinstance(context, str):
            return StepOutcome.failed(STAGE_ERROR, context)
        started = self._clock.now()
        missing = [name for name in SCHEMES if not self._simulations.is_stored(context.keys[name])]
        new: list[StoredSimulation] = []
        counts: dict[str, Any] = {"reused": [name for name in SCHEMES if name not in missing]}
        try:
            hub_pairs = self._read_model.hub_pairs(context.instance_key)
            route_options = self._read_model.route_options(context.instance_key)
            station_bikes = self._read_model.station_bikes(context.instance_key)
            deltas = self._read_model.option_station_deltas(context.instance_key)
            for name in missing:
                if stop.is_set():
                    return StepOutcome.stopped_on_signal()
                # Each scheme from its own start stock: the chains of the two schemes differ.
                instance = simulation_instance_from(
                    hub_pairs,
                    route_options,
                    with_start(station_bikes, context.stocks[name]),
                    deltas,
                )
                outputs = context.rule.simulate(instance, self._scheme(name, context))
                goals = context.version.goals
                new.append(
                    StoredSimulation(
                        key=context.keys[name],
                        instance_key=context.instance_key,
                        outputs=outputs,
                        scheme_kind=name,
                        solve_key=context.solve_key if name == "model_prices" else None,
                        flat_price_kind=goals.flat_price_kind if name == "flat" else None,
                        flat_price_amount_chf=(
                            float(goals.flat_price_per_ride_chf) if name == "flat" else None
                        ),
                        pt_fare_chf=float(goals.pt_fare_chf),
                        car_parking_fee_chf=float(goals.car_parking_fee_chf),
                        demonstrator_version=self._demonstrator_version,
                        duration_s=(self._clock.now() - started).total_seconds(),
                        created_at=self._clock.now(),
                        pt_fare_intermodal_chf=goals.intermodal_fare(),
                    )
                )
                counts[name] = {
                    "travellers": sum(outputs.travellers_per_mode.values()) + outputs.unserved,
                    "displaced": outputs.displaced,
                    "bike_rides": outputs.bike_rides,
                }
            row = self._summary(context, self._simulation_summaries(context, new))
        except SimulationCheckFailed as error:
            return StepOutcome.failed(SIMULATION_CHECK_FAILED, str(error))
        except Exception as error:
            logger.exception("The traveller simulation of run %s failed", run.id)
            return StepOutcome.failed(STAGE_ERROR, f"{type(error).__name__}: {error}")
        if stop.is_set():
            # A cancelled simulation writes nothing.
            return StepOutcome.stopped_on_signal()
        try:
            self._simulations.store(new, self._links(context), summary=row)
        except Exception as error:
            logger.exception("The storing of the simulations of run %s failed", run.id)
            return StepOutcome.failed(STAGE_ERROR, f"{type(error).__name__}: {error}")
        return StepOutcome.done(counts)

    def _simulation_summaries(
        self, context: _Context, new: list[StoredSimulation]
    ) -> dict[str, SimulationSummary]:
        """Each scheme's summary: computed from a new simulation in hand, read for a reused
        one."""
        made: dict[str, SimulationSummary] = {
            item.scheme_kind: simulation_summary(item) for item in new
        }
        found: dict[str, SimulationSummary] = {}
        for name in SCHEMES:
            summary = made.get(name) or self._simulations.summary_of(context.keys[name])
            if summary is None:
                raise ValueError(f"the {name} simulation {context.keys[name]} is not stored")
            found[name] = summary
        return found

    def _scheme(self, name: str, context: _Context) -> PriceScheme:
        goals = context.version.goals
        fare, parking = float(goals.pt_fare_chf), float(goals.car_parking_fee_chf)
        intermodal = goals.intermodal_fare()
        if name == "model_prices":
            return ModelPrices(
                model_bike_prices(self._solves.rows(context.solve_key)),
                fare,
                parking,
                pt_fare_intermodal_chf=intermodal,
            )
        return FlatPrice(
            float(goals.flat_price_per_ride_chf), fare, parking, pt_fare_intermodal_chf=intermodal
        )

    def _linked_under_rule(self, context: _Context) -> list[SimulationLink] | None:
        """The slot's links of both schemes under the current rule, as stored, or None."""
        rule = context.rule
        found = {
            item.price_scheme: SimulationLink(
                item.pricing_version_id,
                item.slot_id,
                item.price_scheme,
                item.rule_id,
                item.rule_version,
                item.simulation_key,
                item.created_at,
            )
            for item in self._simulations.linked_of(context.version.id)
            if item.slot_id == context.slot_id
            and (item.rule_id, item.rule_version, dict(item.rule_parameters))
            == (rule.rule_id, rule.rule_version, dict(rule.parameters))
        }
        if not all(name in found for name in SCHEMES):
            return None
        return [found[name] for name in SCHEMES]

    def _links(self, context: _Context) -> list[SimulationLink]:
        now = self._clock.now()
        return [
            SimulationLink(
                context.version.id,
                context.slot_id,
                name,
                context.rule.rule_id,
                context.rule.rule_version,
                context.keys[name],
                now,
            )
            for name in SCHEMES
        ]

    def _context(self, run: Run, step: RunStep) -> _Context | PreviousSlotMissing | str:
        """The keys of the two simulations, or why there are none."""
        rule = self._rule()
        version = self._pricing_versions.get(run.subject.id)
        if version is None:
            raise PricingVersionNotFound(run.subject.id)
        slot_id = step.slot or self._pricing_versions.slot_ids(version.id)[0]
        # The slot's instance, through its `slot_steps` row: two versions of one instance on
        # different dates both have a slot at the same time (X-2).
        instance_key = self._artifacts.links_of_slot(slot_id).get(StepName.TRAVELLERS_AND_BIKES)
        if instance_key is None:
            return NO_INSTANCE_REASON
        solve_key = self._solves.solve_key_of(version.id, slot_id)
        if solve_key is None:
            return NO_SOLVE_REASON
        stocks: dict[str, StartStock | None] = {}
        for name in SCHEMES:
            found = self._start_stocks.of(version, slot_id, name, rule.rule_id, rule.rule_version)
            if isinstance(found, PreviousSlotMissing):
                return found
            stocks[name] = found
        goals = version.goals
        common: dict[str, Any] = {
            "instance_key": instance_key,
            "rule_id": rule.rule_id,
            "rule_version": rule.rule_version,
            "rule_parameters": rule.parameters,
            "pt_fare_chf": float(goals.pt_fare_chf),
            "car_parking_fee_chf": float(goals.car_parking_fee_chf),
            "pt_fare_intermodal_chf": goals.intermodal_fare(),
        }
        keys = {
            "model_prices": simulation_key(
                **common,
                scheme_kind="model_prices",
                solve_key=solve_key,
                flat_price_kind=None,
                flat_price_amount_chf=None,
                start_stock=stocks["model_prices"],
            ),
            "flat": simulation_key(
                **common,
                scheme_kind="flat",
                solve_key=None,
                flat_price_kind=goals.flat_price_kind,
                flat_price_amount_chf=float(goals.flat_price_per_ride_chf),
                start_stock=stocks["flat"],
            ),
        }
        return _Context(rule, version, slot_id, instance_key, solve_key, keys, stocks)
