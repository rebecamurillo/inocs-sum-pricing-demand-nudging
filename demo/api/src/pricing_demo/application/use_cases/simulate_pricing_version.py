from collections.abc import Callable, Sequence

from pricing_demo.application.ports.clock import Clock
from pricing_demo.application.ports.id_source import IdSource
from pricing_demo.application.ports.pricing_versions import PricingVersions
from pricing_demo.application.ports.simulations import LinkedSimulation, Simulations
from pricing_demo.domain.builds import ComponentUnavailable, RunActive
from pricing_demo.domain.pricing_versions import (
    NoResult,
    PricingVersionNotFound,
    SimulationCurrent,
)
from pricing_demo.domain.runs import (
    Run,
    RunKind,
    RunScope,
    RunState,
    RunStep,
    StepName,
    Subject,
    SubjectType,
)
from pricing_demo.domain.system_status import SystemStatus
from pricing_demo.domain.traveller_simulation import SimulationRule

SCHEMES = ("model_prices", "flat")


def has_rule(linked: LinkedSimulation, rule: SimulationRule) -> bool:
    """Whether the stored simulation ran under `rule`: the triple of id, version, parameters."""
    return (linked.rule_id, linked.rule_version, dict(linked.rule_parameters)) == (
        rule.id,
        rule.version,
        dict(rule.parameters),
    )


class SimulatePricingVersion:
    """Queue a run of kind `simulation` that simulates a version's stored solves again with the
    rule the live worker uses. No solve and no solver probe happen: the run holds one
    `traveller_simulation` step per target slot, in slot order, each reading its slot's stored
    solve; the simulations it adds sit beside the older ones. The targets are the priced slots
    (`is_priced`) whose two schemes are not both simulated under the current rule; with no rule
    reported, every priced slot. A slot that is not priced is never a target. The run has the
    scope `day` but is never the version's day run (that is a pricing run).

    The refusals come in this order: the version is unknown; a run of the version (any kind) is
    queued or running; the version has no priced slot; the worker and storage are not
    available (`can_simulate`; neither the solver nor the trip planner counts); no slot is a
    target (every priced slot has both schemes under the current rule).
    """

    def __init__(
        self,
        pricing_versions: PricingVersions,
        simulations: Simulations,
        system_status: Callable[[], SystemStatus],
        ids: IdSource,
        clock: Clock,
    ) -> None:
        self._pricing_versions = pricing_versions
        self._simulations = simulations
        self._system_status = system_status
        self._ids = ids
        self._clock = clock

    def execute(self, version_id: str) -> Run:
        if self._pricing_versions.get(version_id) is None:
            raise PricingVersionNotFound(version_id)
        active = self._pricing_versions.active_run_id(version_id)
        if active is not None:
            raise RunActive(active)
        priced = self._pricing_versions.priced_slots(version_id)
        if not priced:
            raise NoResult(version_id)
        status = self._system_status()
        verdict = status.can_simulate
        if not verdict.allowed:
            raise ComponentUnavailable(verdict.reasons)
        rule = status.simulation_rule
        linked = self._simulations.linked_of(version_id) if rule is not None else []
        targets = [
            slot_id
            for slot_id in self._pricing_versions.slot_ids(version_id)
            if slot_id in priced and (rule is None or not _is_current(linked, slot_id, rule))
        ]
        if not targets:
            raise SimulationCurrent(version_id)
        run = Run(
            id=self._ids.new_run_id(),
            kind=RunKind.SIMULATION,
            subject=Subject(SubjectType.PRICING_VERSION, version_id),
            state=RunState.QUEUED,
            queued_at=self._clock.now(),
            steps=tuple(
                RunStep(position=position, step=StepName.TRAVELLER_SIMULATION, slot=slot_id)
                for position, slot_id in enumerate(targets, start=1)
            ),
            scope=RunScope.DAY,
        )
        self._pricing_versions.queue_run(run, None, None)
        return run


def _is_current(linked: Sequence[LinkedSimulation], slot_id: str, rule: SimulationRule) -> bool:
    """Whether both schemes of the slot are simulated under `rule`."""
    current = {
        item.price_scheme for item in linked if item.slot_id == slot_id and has_rule(item, rule)
    }
    return all(scheme in current for scheme in SCHEMES)
