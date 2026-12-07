"""A pricing version as a client reads it: its state, its day and slots with their travellers
and the rule results."""

from dataclasses import dataclass

from pricing_demo.application.ports.city_instances import CityInstances
from pricing_demo.application.ports.pair_constants import PairConstantsStore
from pricing_demo.application.ports.pricing_versions import PricingVersions
from pricing_demo.domain.pair_constants import SlotTravellers, baseline_bounds, travellers_at
from pricing_demo.domain.pricing_rules import PricingRuleResult, check_pricing_rules
from pricing_demo.domain.pricing_versions import PricingVersion, Slot, VersionState, draft_state
from pricing_demo.domain.slot_states import day_run_of


@dataclass(frozen=True)
class PricingVersionView:
    version: PricingVersion
    state: VersionState
    slots: tuple[Slot, ...]
    rules: tuple[PricingRuleResult, ...]
    kept_from: tuple[str, str] | None  # id and letter of the version the kept values came from
    last_duration_s: float | None  # the last pricing model step on this data set and radius
    run_id: str | None = None  # the version's latest pricing run
    travellers: tuple[SlotTravellers, ...] = ()  # one per slot, in the order of `slots`
    # The version's day run (`day_run_of`): S-2's failed or cancelled card reads it, since the
    # latest pricing run may be a slot re-run.
    day_run_id: str | None = None


def build_view(
    version: PricingVersion,
    state: VersionState | None,
    instances: CityInstances,
    pricing: PricingVersions,
    pair_constants: PairConstantsStore,
) -> PricingVersionView:
    """The version as read, each slot with its travellers: per hub pair at the baseline
    bounds of the instance version, and the sum over its stored pair constants. A state of
    None is a draft's."""
    slots = tuple(pricing.slots_of(version.id))
    kept = pricing.get(version.kept_from_id) if version.kept_from_id else None
    instance_version = instances.get_version(version.instance_version_id)
    instance = instances.get_instance(instance_version.instance_id) if instance_version else None
    duration = (
        pricing.last_pricing_model_duration_s(
            instance.dataset_id, instance_version.parameters.radius_m
        )
        if instance_version and instance
        else None
    )
    latest_run = pricing.latest_run(version.id)
    day_run = day_run_of(pricing.pricing_runs(version.id))
    travellers: tuple[SlotTravellers, ...] = ()
    if instance_version is not None:
        parameters = instance_version.parameters
        bounds = baseline_bounds(parameters.min_demand, parameters.max_demand)
        baselines = [item.baseline for item in pair_constants.of_version(instance_version.id)]
        travellers = tuple(travellers_at(item.level, bounds, baselines) for item in slots)
    return PricingVersionView(
        version,
        draft_state(len(slots)) if state is None else state,
        slots,
        tuple(check_pricing_rules(version.goals)),
        (kept.id, kept.letter) if kept else None,
        duration,
        latest_run.id if latest_run else None,
        travellers,
        day_run.id if day_run else None,
    )
