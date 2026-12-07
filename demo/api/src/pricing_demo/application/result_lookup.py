"""Finding the result of a pricing version's slot: the one rule every result route and the
showcase share."""

from collections.abc import Mapping
from dataclasses import dataclass

from pricing_demo.application.ports.pricing_versions import PricingVersions
from pricing_demo.application.ports.simulations import SimulationLink, Simulations
from pricing_demo.application.ports.solves import SolveRecord, Solves, StoredResultSummary
from pricing_demo.domain.derived_result import DERIVATION_VERSION
from pricing_demo.domain.pricing_versions import (
    PricingVersion,
    PricingVersionNotFound,
    ResultNotFound,
)
from pricing_demo.domain.runs import Run
from pricing_demo.domain.slot_states import priced_by
from pricing_demo.domain.slots import ResolvedSlot, parse_slot, resolve_slot, slot_id

SCHEMES = ("model_prices", "flat")


@dataclass(frozen=True)
class FoundResult:
    version: PricingVersion
    # The slot's `HHMM`, and how the request selected it.
    slot: ResolvedSlot
    run: Run
    solve: SolveRecord
    summary: StoredResultSummary
    # The latest simulation of each scheme: the link with the greatest `created_at` (the
    # greatest rule version on a tie).
    links: Mapping[str, SimulationLink]

    @property
    def slot_id(self) -> str:
        return slot_id(self.version.id, self.slot.time)


class ResultLookup:
    """A slot has a result when it is priced (`is_priced`, the one predicate of
    ARCHITECTURE.md § 3.3: the version's state reads it too), a pricing run of the version
    priced it, its solve is stored with a summary of the current derivation version, and both
    schemes are simulated. The version's latest pricing run never decides it: a slot re-run
    queued, running, failed or cancelled, or a day run cancelled after some slots ended, leaves
    every priced slot its result."""

    def __init__(self, pricing: PricingVersions, solves: Solves, simulations: Simulations) -> None:
        self._pricing = pricing
        self._solves = solves
        self._simulations = simulations

    def find(self, version_id: str, key: str | None = None) -> FoundResult:
        """The result of the slot `key` names through the one slot parser (`resolve_slot`):
        absent, or a slot without a result, selects the first slot with one. Raises
        `PricingVersionNotFound`, `SlotUnknown`, and `ResultNotFound` when no slot has a
        result."""
        version = self._version(version_id)
        times = self._times(version_id)
        results = self._results(version, times)
        resolved = resolve_slot(
            key, times, results, version.origin, version.instance_version_id, version_id
        )
        return self._found(results[resolved.time], resolved)

    def find_exact(self, version_id: str, key: str | None) -> FoundResult:
        """As `find`, but a named slot without a result raises `ResultNotFound`: no fallback."""
        version = self._version(version_id)
        if key is None:
            return self.find(version_id, None)
        times = self._times(version_id)
        time, legacy = parse_slot(
            key, times, version.origin, version.instance_version_id, version_id
        )
        results = self._results(version, [time])
        if time not in results:
            raise ResultNotFound(version_id)
        return self._found(results[time], ResolvedSlot(time, resolved_from_legacy=legacy))

    def priced_times(self, version_id: str) -> list[str]:
        """The `HHMM` of every slot of the version with a result, in time order."""
        version = self._version(version_id)
        return sorted(self._results(version, self._times(version_id)))

    def _version(self, version_id: str) -> PricingVersion:
        version = self._pricing.get(version_id)
        if version is None:
            raise PricingVersionNotFound(version_id)
        return version

    def _times(self, version_id: str) -> list[str]:
        return [item.time for item in self._pricing.slots_of(version_id)]

    def _results(self, version: PricingVersion, times: list[str]) -> dict[str, FoundResult]:
        """The result of each of `times` that has one."""
        priced = self._pricing.priced_slots(version.id)
        if not priced:
            return {}
        runs = self._pricing.pricing_runs(version.id)
        links = self._simulations.links_of(version.id)
        found: dict[str, FoundResult] = {}
        for time in times:
            slot = slot_id(version.id, time)
            if slot not in priced:
                continue
            run = priced_by(slot, runs)
            if run is None:
                continue
            solve = self._solves.solve_of(version.id, slot)
            summary = (
                None if solve is None else self._solves.summary_of(solve.key, DERIVATION_VERSION)
            )
            if solve is None or summary is None:
                continue
            latest: dict[str, SimulationLink] = {}
            for link in links:
                if link.slot_id != slot:
                    continue
                known = latest.get(link.price_scheme)
                if known is None or (link.created_at, link.rule_version) > (
                    known.created_at,
                    known.rule_version,
                ):
                    latest[link.price_scheme] = link
            if all(scheme in latest for scheme in SCHEMES):
                found[time] = FoundResult(version, ResolvedSlot(time), run, solve, summary, latest)
        return found

    @staticmethod
    def _found(result: FoundResult, resolved: ResolvedSlot) -> FoundResult:
        return FoundResult(
            result.version,
            resolved,
            result.run,
            result.solve,
            result.summary,
            result.links,
        )
