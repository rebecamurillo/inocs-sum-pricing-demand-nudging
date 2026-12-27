import logging
from collections.abc import Callable
from dataclasses import dataclass, field

from pricing_demo.application.ports.artifacts import Artifacts
from pricing_demo.application.ports.city_instances import CityInstances
from pricing_demo.application.ports.clock import Clock
from pricing_demo.application.ports.pricing_versions import PricingVersions
from pricing_demo.application.ports.read_model import ReadModel
from pricing_demo.application.ports.route_failures import RouteFailures
from pricing_demo.application.ports.run_queue import RunQueue
from pricing_demo.application.ports.simulations import Simulations, SimulationSummary
from pricing_demo.application.ports.slot_summaries import SlotSummaries
from pricing_demo.application.ports.solves import Solves
from pricing_demo.application.ports.traveller_simulation import TravellerSimulation
from pricing_demo.application.slot_summary_inputs import SlotSummaryInputs
from pricing_demo.application.start_stocks import StartStocks
from pricing_demo.domain.pricing_versions import PricingVersion
from pricing_demo.domain.slot_summary import SLOT_SUMMARY_DERIVATION_VERSION

logger = logging.getLogger(__name__)

SCHEMES = ("model_prices", "flat")


@dataclass(frozen=True)
class BackfillResult:
    written: int
    # Each slot whose stored inputs could not be read, with the reason.
    skipped: list[tuple[str, str]] = field(default_factory=list)


class BackfillSlotSummaries:
    """Writes the summary of every priced slot that has both simulations under the current
    rule (its id, version and parameters) and no row for the current derivation and that rule,
    migrated slots included (ARCHITECTURE.md § 6.1). A slot priced under an earlier rule only
    gets no row: "simulate again" re-simulates it. Idempotent: a second run writes nothing.

    A slot whose stored inputs cannot be read is logged with its id, skipped and reported; the
    other slots are still written."""

    def __init__(
        self,
        rule: Callable[[], TravellerSimulation],
        instances: CityInstances,
        pricing_versions: PricingVersions,
        artifacts: Artifacts,
        read_model: ReadModel,
        solves: Solves,
        simulations: Simulations,
        route_failures: RouteFailures,
        queue: RunQueue,
        summaries: SlotSummaries,
        clock: Clock,
    ) -> None:
        self._rule = rule
        self._instances = instances
        self._pricing_versions = pricing_versions
        self._simulations = simulations
        self._summaries = summaries
        self._clock = clock
        self._inputs = SlotSummaryInputs(
            artifacts,
            read_model,
            solves,
            route_failures,
            queue,
            StartStocks(pricing_versions, artifacts, read_model, simulations),
        )

    def execute(self) -> BackfillResult:
        rule = self._rule()
        skipped: list[tuple[str, str]] = []
        written = 0
        for item in self._instances.menu():
            for instance_version in item.versions:
                for listed in self._pricing_versions.list_for(instance_version.id):
                    written += self._backfill_version(listed.version, rule, skipped)
        return BackfillResult(written, skipped)

    def _backfill_version(
        self, version: PricingVersion, rule: TravellerSimulation, skipped: list[tuple[str, str]]
    ) -> int:
        priced = self._pricing_versions.priced_slots(version.id)
        if not priced:
            return 0
        slot_ids = [
            slot.id for slot in self._pricing_versions.slots_of(version.id) if slot.id in priced
        ]
        stored = self._summaries.current(
            slot_ids, SLOT_SUMMARY_DERIVATION_VERSION, rule.rule_id, rule.rule_version
        )
        current = (rule.rule_id, rule.rule_version, dict(rule.parameters))
        keys: dict[str, dict[str, str]] = {}
        for link in self._simulations.linked_of(version.id):
            if (link.rule_id, link.rule_version, dict(link.rule_parameters)) == current:
                keys.setdefault(link.slot_id, {})[link.price_scheme] = link.simulation_key
        written = 0
        for slot_id in slot_ids:
            found = keys.get(slot_id, {})
            if slot_id in stored or not all(name in found for name in SCHEMES):
                continue
            try:
                simulations: dict[str, SimulationSummary] = {}
                for name in SCHEMES:
                    summary = self._simulations.summary_of(found[name])
                    if summary is None:
                        raise ValueError(f"the {name} simulation {found[name]} is not stored")
                    simulations[name] = summary
                row = self._inputs.summarise(
                    version,
                    slot_id,
                    rule.rule_id,
                    rule.rule_version,
                    simulations,
                    self._clock.now(),
                )
                self._summaries.put(row)
            except Exception as error:
                logger.exception("The slot summary of slot %s could not be written", slot_id)
                skipped.append((slot_id, f"{type(error).__name__}: {error}"))
                continue
            written += 1
        return written
