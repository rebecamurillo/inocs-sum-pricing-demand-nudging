"""A pricing version as a client reads it: its state, its day and slots and the rule
results."""

from dataclasses import dataclass

from pricing_demo.application.ports.city_instances import CityInstances
from pricing_demo.application.ports.pricing_versions import PricingVersions
from pricing_demo.domain.pricing_rules import PricingRuleResult, check_pricing_rules
from pricing_demo.domain.pricing_versions import PricingState, PricingVersion, Slot


@dataclass(frozen=True)
class PricingVersionView:
    version: PricingVersion
    state: PricingState
    slots: tuple[Slot, ...]
    rules: tuple[PricingRuleResult, ...]
    kept_from: tuple[str, str] | None  # id and letter of the version the kept values came from
    last_duration_s: float | None  # the last pricing model step on this data set and radius
    run_id: str | None = None  # the version's latest pricing run


def build_view(
    version: PricingVersion,
    state: PricingState,
    instances: CityInstances,
    pricing: PricingVersions,
) -> PricingVersionView:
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
    return PricingVersionView(
        version,
        state,
        slots,
        tuple(check_pricing_rules(version.goals)),
        (kept.id, kept.letter) if kept else None,
        duration,
        latest_run.id if latest_run else None,
    )
