import logging
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from typing import Any

from pricing_demo.application.ports.artifact_files import ArtifactFiles
from pricing_demo.application.ports.artifacts import Artifact, Artifacts
from pricing_demo.application.ports.build_sources import BuildSources
from pricing_demo.application.ports.clock import Clock
from pricing_demo.application.ports.component_probe import ComponentProbe
from pricing_demo.application.ports.component_reports import ComponentReports
from pricing_demo.application.ports.pricing_solver import PricingSolver, SolveRequest
from pricing_demo.application.ports.pricing_versions import PricingVersions
from pricing_demo.application.ports.read_model import ReadModel
from pricing_demo.application.ports.run_queue import RunQueue
from pricing_demo.application.ports.solves import Solves, StoredResultSummary
from pricing_demo.application.ports.step_executor import StepOutcome, StopSignal
from pricing_demo.application.ports.tipping_prices import TippingPriceRequest, TippingPrices
from pricing_demo.application.ports.traveller_simulation import TravellerSimulation
from pricing_demo.application.run_step_writes import write_kept, write_key
from pricing_demo.application.start_stocks import PreviousSlotMissing, StartStocks
from pricing_demo.domain.derived_result import DERIVATION_VERSION, summarise_result
from pricing_demo.domain.failure_codes import (
    PREVIOUS_SLOT_MISSING,
    SOLVER_SIZE_LIMITED,
    failure_reason,
)
from pricing_demo.domain.pricing_keys import (
    FIXED_SOLVER_INPUTS,
    KEPT_SOLVE_REASON,
    solve_inputs,
    solve_key,
    solver_goals,
)
from pricing_demo.domain.pricing_versions import SEEDED, PricingVersion, PricingVersionNotFound
from pricing_demo.domain.run_recovery import STAGE_ERROR
from pricing_demo.domain.runs import Run, RunStep, StepName
from pricing_demo.domain.slots import slot_time
from pricing_demo.domain.solves import PT_BIKE, SolveRow
from pricing_demo.domain.start_stock import StartStock, with_start
from pricing_demo.domain.system_status import ComponentState

logger = logging.getLogger(__name__)

NO_INSTANCE_REASON = "the step's input key is not known: the instance version has no stored build"
NO_FINGERPRINT_REASON = (
    "the step's input key is not known: the runner has not reported the pricing package"
)
NO_START_STOCK_REASON = (
    "the step's start stock is not known: the worker was built without the start stock rule"
)
INSTANCE_FILE = "Instance_1.json"


def solve_counts(rows: list[SolveRow], status_name: str) -> dict[str, Any]:
    """What a solve counted: the hub pairs it prices, the options it offers, its status."""
    offered = [row for row in rows if row.type == PT_BIKE]
    return {
        "hub_pairs_priced": len({(row.origin_hub, row.destination_hub) for row in offered}),
        "options_offered": len(offered),
        "solver_status_name": status_name,
    }


@dataclass(frozen=True)
class _StepInputs:
    key: str
    inputs: Mapping[str, Any]
    instance_key: str
    package_fingerprint: str
    # The slot's own start stock (`domain/start_stock.py`); None for a seeded version at scale 1.
    stock: StartStock | None


class PricingModelStepExecutor:
    """Runs and keeps the pricing model step of a pricing run (`StepExecutor` and `StepKeeper`).

    The worker computes the step's key itself (ARCHITECTURE.md § 3.2) and writes it to the run
    step: a stored solve with the key decides `kept`, not anything the API knew when it queued
    the run.

    A version with a stock rule or a stock scale of its own solves each slot from its start
    stock (`StartStocks`, the `model_prices` chain under the simulation rule the next step
    links under): in the key, in the instance file the solver reads, and in the result
    summary. A chained slot whose previous slot left no end stock fails
    `previous_slot_missing` before anything is probed or copied.

    After a solve, and before its files move, the tipping price and the best other option of
    each offered bike option (`TippingPrices`, rule `tipping-price v1`) are computed from the
    working instance at the slot's fares and stored with the solve; a stored solve without them
    is not kept but solved again.
    """

    def __init__(
        self,
        solver: PricingSolver,
        probe: ComponentProbe,
        reports: ComponentReports,
        worker_id: str,
        files: ArtifactFiles,
        artifacts: Artifacts,
        solves: Solves,
        pricing_versions: PricingVersions,
        queue: RunQueue,
        sources: BuildSources,
        clock: Clock,
        read_model: ReadModel,
        *,
        start_stocks: StartStocks | None = None,
        rule: Callable[[], TravellerSimulation] | None = None,
        tipping_prices: TippingPrices,
    ) -> None:
        self._solver = solver
        self._tipping_prices = tipping_prices
        self._probe = probe
        self._reports = reports
        self._worker_id = worker_id
        self._files = files
        self._artifacts = artifacts
        self._solves = solves
        self._pricing_versions = pricing_versions
        self._queue = queue
        self._sources = sources
        self._clock = clock
        self._read_model = read_model
        # None in a composition that only runs seeded versions at scale 1: any other version
        # fails the step with `NO_START_STOCK_REASON`, never runs seeded.
        self._start_stocks = start_stocks
        self._rule = rule

    def keep(self, run: Run, step: RunStep) -> bool:
        version, slot_id = self._subject(run, step)
        found = self._key(version, slot_id, run, step)
        if not isinstance(found, _StepInputs) or not self._solves.is_stored(found.key):
            return False
        key = found.key
        offers = any(row.type == PT_BIKE for row in self._solves.rows(key))
        if offers and not self._solves.has_tipping_prices(key):
            # A solve stored before its tipping prices existed: solved again, they are added.
            return False
        try:
            self._solves.link_stored(key, version.id, slot_id, self._clock.now())
        except KeyError:
            # The solve's rows are stored and no version points to them any more: solve again.
            return False
        record = self._solves.solve_of(version.id, slot_id)
        assert record is not None  # linked just above
        if self._solves.summary_of(key, DERIVATION_VERSION) is None:
            # A solve stored before its summary existed, or under an older derivation version.
            try:
                summary = self._summary(
                    version,
                    found.instance_key,
                    key,
                    self._solves.rows(key),
                    record.quality.objective_value,
                    self._solves.package_summary_of(key),
                    found.stock,
                )
            except ValueError:
                # The execution reports the reason when it solves and stores again.
                return False
            self._solves.store_summary(summary)
        counts = solve_counts(self._solves.rows(key), record.quality.solver_status_name)
        write_kept(self._queue, run.id, step, KEPT_SOLVE_REASON, counts)
        return True

    def execute(self, run: Run, step: RunStep, stop: StopSignal) -> StepOutcome:
        version, slot_id = self._subject(run, step)
        found = self._key(version, slot_id, run, step)
        if isinstance(found, PreviousSlotMissing):
            return StepOutcome.failed(PREVIOUS_SLOT_MISSING, failure_reason(PREVIOUS_SLOT_MISSING))
        if isinstance(found, str):
            return StepOutcome.failed(STAGE_ERROR, found)
        key, inputs, instance_key, fingerprint, stock = (
            found.key,
            found.inputs,
            found.instance_key,
            found.package_fingerprint,
            found.stock,
        )
        refused = self._reprobe()
        if refused is not None:
            return refused
        working = self._files.working_dir(run.id, StepName.PRICING_MODEL)
        self._files.copy_upstream(
            StepName.TRAVELLERS_AND_BIKES, instance_key, [INSTANCE_FILE], working
        )
        values = version.goals.as_dict()
        outcome = self._solver.solve(
            SolveRequest(
                run.id,
                working,
                solver_goals(version.goals),
                dict(FIXED_SOLVER_INPUTS),
                fingerprint,
                slot_time(slot_id),
                station_inventory=None if stock is None else dict(stock.bikes),
            ),
            stop,
        )
        if outcome.stopped:
            # A step that was stopped leaves nothing to resume from (ARCHITECTURE.md § 4.5).
            self._files.discard(working)
            return StepOutcome.stopped_on_signal()
        if outcome.failure_code is not None or outcome.solve is None:
            # The working directory stays until the step succeeds or the run is deleted.
            return StepOutcome.failed(
                outcome.failure_code or STAGE_ERROR,
                outcome.failure_reason or "the solver returned no solve",
                log_excerpt=outcome.log_excerpt,
            )
        # A key stored before its tipping prices existed keeps its first rows (`Solves.store`),
        # and a re-solve may offer other options without travellers: price the stored ones.
        stored_rows = self._solves.rows(key)
        offered = [
            (row.origin_hub, row.destination_hub, row.arc_id)
            for row in (stored_rows or outcome.solve.rows)
            if row.type == PT_BIKE
        ]
        tipping = self._tipping_prices.compute(
            TippingPriceRequest(
                run.id,
                working,
                offered,
                values["pt_fare_chf"],
                values["car_parking_fee_chf"],
                float(FIXED_SOLVER_INPUTS["dep_cost"]),  # type: ignore[arg-type]
                version.goals.pt_fare_intermodal_chf,
            ),
            stop,
        )
        if tipping.stopped:
            self._files.discard(working)
            return StepOutcome.stopped_on_signal()
        if tipping.failure_code is not None:
            return StepOutcome.failed(
                tipping.failure_code,
                tipping.failure_reason or "the tipping prices could not be computed",
                log_excerpt=tipping.log_excerpt,
            )
        counts = solve_counts(list(outcome.solve.rows), outcome.solve.quality.solver_status_name)
        try:
            # Computed before the files move, so a failure leaves the working directory intact.
            summary = self._summary(
                version,
                instance_key,
                key,
                list(outcome.solve.rows),
                outcome.solve.quality.objective_value,
                outcome.solve.package_summary,
                stock,
            )
            path, stored = self._files.store(
                StepName.PRICING_MODEL, key, working, list(outcome.output_files)
            )
            now = self._clock.now()
            artifact = Artifact(
                key,
                StepName.PRICING_MODEL,
                inputs,
                stored,
                str(path),
                fingerprint,
                now,
                run.id,
                counts,
            )
            self._solves.store(
                artifact, outcome.solve, version.id, slot_id, now, summary, tipping.prices
            )
        except Exception as error:
            logger.exception("The storing of the solve of run %s failed", run.id)
            return StepOutcome.failed(
                STAGE_ERROR, f"{type(error).__name__}: {error}", log_excerpt=outcome.log_excerpt
            )
        self._files.discard(working)
        return StepOutcome.done(counts, log_excerpt=outcome.log_excerpt)

    def _summary(
        self,
        version: PricingVersion,
        instance_key: str,
        key: str,
        rows: list[SolveRow],
        objective_value: float | None,
        package_summary: Mapping[str, object] | None,
        stock: StartStock | None,
    ) -> StoredResultSummary:
        """The numbers of the solve's result, from its rows and the instance it solved, its
        stations at the slot's actual start stock."""
        hubs_key = self._artifacts.links_of(version.instance_version_id).get(StepName.HUBS)
        if hubs_key is None:
            raise ValueError("the instance version has no stored hubs")
        numbers = summarise_result(
            rows,
            self._read_model.route_options(instance_key),
            self._read_model.option_station_deltas(instance_key),
            with_start(self._read_model.station_bikes(instance_key), stock),
            self._read_model.hubs(hubs_key),
            self._read_model.hub_pairs(instance_key),
            version.goals,
            objective_value,
        )
        return StoredResultSummary(
            key, DERIVATION_VERSION, numbers, package_summary, self._clock.now()
        )

    def _subject(self, run: Run, step: RunStep) -> tuple[PricingVersion, str]:
        version = self._pricing_versions.get(run.subject.id)
        if version is None:
            raise PricingVersionNotFound(run.subject.id)
        slot_id = step.slot or self._pricing_versions.slot_ids(version.id)[0]
        return version, slot_id

    def _instance_key(self, slot_id: str) -> str | None:
        """The slot's instance, through its `slot_steps` row: never the instance version's or a
        lookup by the slot's time (X-2)."""
        return self._artifacts.links_of_slot(slot_id).get(StepName.TRAVELLERS_AND_BIKES)

    def _stock(
        self, version: PricingVersion, slot_id: str
    ) -> StartStock | PreviousSlotMissing | str | None:
        """The slot's start stock under the `model_prices` chain of the current rule; or the
        reason it is not known."""
        if version.stock_rule == SEEDED and float(version.stock_scale) == 1:
            return None
        if self._start_stocks is None or self._rule is None:
            return NO_START_STOCK_REASON
        rule = self._rule()
        return self._start_stocks.of(
            version, slot_id, "model_prices", rule.rule_id, rule.rule_version
        )

    def _key(
        self, version: PricingVersion, slot_id: str, run: Run, step: RunStep
    ) -> _StepInputs | PreviousSlotMissing | str:
        """The step's key and inputs, written to the run step; or why it has none."""
        instance_key = self._instance_key(slot_id)
        if instance_key is None:
            return NO_INSTANCE_REASON
        fingerprint = self._sources.package_fingerprint()
        if fingerprint is None:
            return NO_FINGERPRINT_REASON
        stock = self._stock(version, slot_id)
        if isinstance(stock, PreviousSlotMissing | str):
            return stock
        key = solve_key(version.goals, instance_key, fingerprint, start_stock=stock)
        write_key(self._queue, run.id, step, key)
        return _StepInputs(
            key,
            solve_inputs(version.goals, instance_key, fingerprint, start_stock=stock),
            instance_key,
            fingerprint,
            stock,
        )

    def _reprobe(self) -> StepOutcome | None:
        """Probe the solver again, report what it answered, and refuse a solver that cannot
        solve: the answer the API judged on may be old."""
        status = self._probe.check()
        self._reports.write(status, self._worker_id, self._clock.now())
        if status.state is ComponentState.LIMITED:
            return StepOutcome.failed(SOLVER_SIZE_LIMITED, failure_reason(SOLVER_SIZE_LIMITED))
        if status.state is ComponentState.UNAVAILABLE:
            return StepOutcome.failed(
                STAGE_ERROR,
                failure_reason(
                    STAGE_ERROR, exception_type="SolverUnavailable", message=status.reason
                ),
            )
        return None
