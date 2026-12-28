from collections.abc import Mapping
from typing import cast

from pricing_demo.application.ports.builds import Builds
from pricing_demo.application.ports.city_datasets import CityDatasets
from pricing_demo.application.ports.city_instances import CityInstances
from pricing_demo.application.ports.clock import Clock
from pricing_demo.application.ports.pair_constants import PairConstantsStore
from pricing_demo.application.ports.pricing_versions import PricingVersions
from pricing_demo.application.pricing_version_view import PricingVersionView, build_view
from pricing_demo.application.use_cases.list_service_dates import ListServiceDates
from pricing_demo.domain.city_instances import InstanceVersionNotFound, Number
from pricing_demo.domain.pricing_versions import (
    DEFAULT_STOCK_SCALE,
    INTERMODAL_FARE,
    SEEDED,
    DateNotOffered,
    InstanceNotBuilt,
    StockRule,
    UnknownBasedOn,
    VersionDay,
    copied_day,
    date_changed,
    default_day,
    duplicated_goals,
    new_draft_goals,
    next_day,
)
from pricing_demo.domain.runs import RunState
from pricing_demo.domain.start_stock import check_stock_rule, check_stock_scale


class CreatePricingVersion:
    """Starts a pricing version on a built instance version: from the defaults, keeping the
    fare, parking fee, options shown and flat price of the last sealed one, or as a copy of
    `based_on` (its goals; its day and levels too when it was set up as a day, the default day
    when it was priced as one period). The day starts as the default day (no date, 06:00 to
    18:00 every hour, every slot at 100 %), then takes the `day` and `levels` sent, under the
    rules of `next_day`; the dates offered are read only when the request sets a date other
    than the one the draft would otherwise hold. The stock rule and stock scale are checked
    before anything is read or stored; absent, they are `based_on`'s, else `seeded` and 1."""

    def __init__(
        self,
        instances: CityInstances,
        builds: Builds,
        pricing: PricingVersions,
        clock: Clock,
        datasets: CityDatasets,
        pair_constants: PairConstantsStore,
        dates: ListServiceDates,
    ) -> None:
        self._instances = instances
        self._builds = builds
        self._pricing = pricing
        self._clock = clock
        self._datasets = datasets
        self._pair_constants = pair_constants
        self._dates = dates

    def execute(
        self,
        instance_version_id: str,
        name: str | None,
        based_on_id: str | None,
        day: VersionDay | None = None,
        levels: Mapping[str, int] | None = None,
        stock_rule: str | None = None,
        stock_scale: Number | None = None,
        pt_fare_intermodal_chf: Number | None = None,
    ) -> PricingVersionView:
        """`pt_fare_intermodal_chf`, when given, replaces the integrated fare the draft kept
        or duplicated (a scenario-2 day of `play-data` is created with it)."""
        if stock_rule is not None:
            check_stock_rule(stock_rule)
        if stock_scale is not None:
            check_stock_scale(stock_scale)
        instance_version = self._instances.get_version(instance_version_id)
        instance = (
            None
            if instance_version is None
            else self._instances.get_instance(instance_version.instance_id)
        )
        dataset = None if instance is None else self._datasets.get(instance.dataset_id)
        if dataset is None:
            raise InstanceVersionNotFound(instance_version_id)
        built = self._builds.latest_build_states([instance_version_id])
        if built.get(instance_version_id) is not RunState.SUCCEEDED:
            raise InstanceNotBuilt(instance_version_id)
        if based_on_id is not None:
            source = self._pricing.get(based_on_id)
            if source is None or source.instance_version_id != instance_version_id:
                raise UnknownBasedOn(based_on_id)
            goals = duplicated_goals(source.goals)
            kept_from_id: str | None = based_on_id
            base = copied_day(source, self._pricing.slots_of(source.id))
            rule: StockRule = source.stock_rule
            scale: Number = source.stock_scale
        else:
            previous = self._pricing.previous_sealed(instance_version_id)
            goals = new_draft_goals(previous.goals if previous else None)
            kept_from_id = previous.id if previous else None
            base = default_day()
            rule, scale = SEEDED, DEFAULT_STOCK_SCALE
        if pt_fare_intermodal_chf is not None:
            goals = goals.replacing({INTERMODAL_FARE: pt_fare_intermodal_chf})
        new_day = next_day(base, day, levels) if day is not None or levels is not None else base
        if day is not None and date_changed(base.date, day):
            assert day.date is not None
            if day.date not in self._dates.execute(instance_version_id).dates:
                raise DateNotOffered(day.date)
        version = self._pricing.create_draft(
            instance_version_id,
            name,
            goals,
            new_day,
            based_on_id,
            self._clock.now(),
            kept_from_id,
            # Checked above: one of `STOCK_RULES`.
            stock_rule=rule if stock_rule is None else cast(StockRule, stock_rule),
            stock_scale=scale if stock_scale is None else stock_scale,
        )
        return build_view(version, None, self._instances, self._pricing, self._pair_constants)
