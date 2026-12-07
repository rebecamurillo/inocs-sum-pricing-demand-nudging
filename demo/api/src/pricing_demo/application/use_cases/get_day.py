from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass

from pricing_demo.application.day_guard import ensure_day_started, stored_version
from pricing_demo.application.ports.builds import Builds
from pricing_demo.application.ports.pricing_versions import PricingVersions
from pricing_demo.application.ports.run_repository import RunRepository
from pricing_demo.application.ports.slot_summaries import SlotSummaries
from pricing_demo.application.ports.solves import Solves
from pricing_demo.domain.compute_time import ComputeTime, compute_time
from pricing_demo.domain.day_figures import DayFigures, DaySlotState, day_figures
from pricing_demo.domain.day_runs import SlotFailure
from pricing_demo.domain.pricing_versions import PricingVersion, Slot
from pricing_demo.domain.runs import Run, RunKind, RunScope, RunState
from pricing_demo.domain.slot_states import is_priced, merged_slots
from pricing_demo.domain.slot_summary import (
    SLOT_SUMMARY_DERIVATION_VERSION,
    SlotSummary,
    slot_reading,
)
from pricing_demo.domain.system_status import SystemStatus

_AGAIN: Mapping[RunState, DaySlotState] = {
    RunState.QUEUED: "waiting_again",
    RunState.RUNNING: "running_again",
}


@dataclass(frozen=True)
class DaySlot:
    slot: Slot
    state: DaySlotState
    # Of the latest run that touched the slot; None when it did not fail.
    failure: SlotFailure | None
    # The slot's current summary (derivation and rule); None without one.
    summary: SlotSummary | None


@dataclass(frozen=True)
class DayView:
    version: PricingVersion
    slots: tuple[DaySlot, ...]
    figures: DayFigures | None
    compute_time: ComputeTime


def _again(slot_id: str, runs: Sequence[Run]) -> DaySlotState | None:
    """`waiting_again` or `running_again` while a run of scope `slot` on the slot is queued or
    running (the latest such run)."""
    active = [
        run
        for run in runs
        if run.kind is RunKind.PRICING
        and run.scope is RunScope.SLOT
        and run.slot == slot_id
        and run.state in _AGAIN
    ]
    if not active:
        return None
    return _AGAIN[max(active, key=lambda run: (run.queued_at, run.id)).state]


class GetDay:
    """The day of a version whose day run has started: every slot with its state and summary,
    the day's figures and the compute time (ARCHITECTURE.md § 6.2, § 4.5).

    The reads do not grow with the slot count, in this order: the version and its slots, the
    current simulation rule, the slots' current summaries in one read, the version's runs with
    their steps, the priced-ness of all its slots in one read, the instance version's latest
    succeeded build run. No solve row and no simulation row is read."""

    def __init__(
        self,
        pricing_versions: PricingVersions,
        system_status: Callable[[], SystemStatus],
        summaries: SlotSummaries,
        runs: RunRepository,
        solves: Solves,
        builds: Builds,
    ) -> None:
        self._pricing_versions = pricing_versions
        self._system_status = system_status
        self._summaries = summaries
        self._runs = runs
        self._solves = solves
        self._builds = builds

    def execute(self, version_id: str) -> DayView:
        version = stored_version(self._pricing_versions, version_id)
        # The slots with their levels: one read, as `slot_ids` is.
        slots = self._pricing_versions.slots_of(version_id)
        slot_ids = [item.id for item in slots]
        rule = self._system_status().simulation_rule
        current: dict[str, SlotSummary] = (
            {}
            if rule is None
            else self._summaries.current(
                slot_ids, SLOT_SUMMARY_DERIVATION_VERSION, rule.id, rule.version
            )
        )
        runs = self._runs.runs_of_pricing_version(version_id)
        ensure_day_started(version, runs)
        inputs = self._solves.priced_inputs_of(version_id)
        priced = {
            slot_id
            for slot_id, found in inputs.items()
            if is_priced(found.has_solution, found.simulations)
        }
        build_run = self._builds.latest_succeeded_build_run(version.instance_version_id)

        merged = merged_slots(slot_ids, runs, priced)
        day_slots = tuple(
            DaySlot(
                slot,
                _again(slot.id, runs) or slot_reading(state.priced, current.get(slot.id)),
                state.failure,
                current.get(slot.id),
            )
            for slot, state in zip(slots, merged, strict=True)
        )
        figures = day_figures(
            [(item.slot.id, item.state, item.summary) for item in day_slots],
            float(version.goals.lowest_price_chf),
            "" if rule is None else f"{rule.id} v{rule.version}",
        )
        return DayView(version, day_slots, figures, compute_time(runs, slot_ids, build_run))
