from collections.abc import Mapping
from typing import cast

from pricing_demo.application.ports.city_instances import CityInstances
from pricing_demo.application.ports.pair_constants import PairConstantsStore
from pricing_demo.application.ports.pricing_versions import PricingVersions
from pricing_demo.application.pricing_version_view import PricingVersionView, build_view
from pricing_demo.application.use_cases.list_service_dates import ListServiceDates
from pricing_demo.domain.city_instances import Number, VersionSealed
from pricing_demo.domain.pricing_versions import (
    DateNotOffered,
    DraftDay,
    PricingVersionNotFound,
    StockRule,
    VersionDay,
    date_changed,
    draft_day_of,
    next_day,
)
from pricing_demo.domain.start_stock import check_stock_rule, check_stock_scale


class UpdatePricingVersion:
    """Stores the goals as sent and reports their rules; nothing is corrected. A `day` or
    `levels` gives the draft a new day under the rules of `next_day`, whose refusals store
    nothing; the dates offered are read only when the request sets a date other than the
    stored one, so a save of the levels, the times or the goals works while the trip planner
    is down. A stock rule or stock scale is checked after the seal (`VersionSealed` answers
    first) and before anything is stored. Only the integrated fare
    (`pt_fare_intermodal_chf`) may be changed to None: the PT fare then applies again."""

    def __init__(
        self,
        instances: CityInstances,
        pricing: PricingVersions,
        pair_constants: PairConstantsStore,
        dates: ListServiceDates,
    ) -> None:
        self._instances = instances
        self._pricing = pricing
        self._pair_constants = pair_constants
        self._dates = dates

    def execute(
        self,
        version_id: str,
        changes: Mapping[str, Number | None],
        name: str | None = None,
        day: VersionDay | None = None,
        levels: Mapping[str, int] | None = None,
        stock_rule: str | None = None,
        stock_scale: Number | None = None,
    ) -> PricingVersionView:
        version = self._pricing.get(version_id)
        if version is None:
            raise PricingVersionNotFound(version_id)
        if version.status == "sealed":
            raise VersionSealed(version_id)
        if stock_rule is not None:
            check_stock_rule(stock_rule)
        if stock_scale is not None:
            check_stock_scale(stock_scale)
        new_day: DraftDay | None = None
        if day is not None or levels is not None:
            current = draft_day_of(version, self._pricing.slots_of(version_id))
            new_day = next_day(current, day, levels)
            if day is not None and date_changed(current.date, day):
                assert day.date is not None
                offered = self._dates.execute(version.instance_version_id).dates
                if day.date not in offered:
                    raise DateNotOffered(day.date)
        updated = self._pricing.update_draft(
            version_id,
            changes,
            name,
            new_day,
            # Checked above: one of `STOCK_RULES`.
            stock_rule=None if stock_rule is None else cast(StockRule, stock_rule),
            stock_scale=stock_scale,
        )
        return build_view(updated, None, self._instances, self._pricing, self._pair_constants)
