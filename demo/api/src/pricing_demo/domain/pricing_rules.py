"""The rules a pricing version's goals are checked against. Rules report; they never correct."""

from collections.abc import Sequence
from dataclasses import dataclass

from pricing_demo.domain.city_instances import Number
from pricing_demo.domain.errors import DomainError
from pricing_demo.domain.pricing_versions import INTERMODAL_FARE, PricingGoals

# The plain name of each amount, as the form labels it.
AMOUNT_NAMES = (
    ("cost_bike_chf", "Cost of one ride"),
    ("lowest_price_chf", "Lowest price of a ride"),
    ("ridership_weight", "Ridership weight"),
    ("station_balance_weight", "Station balance weight"),
    ("pt_fare_chf", "Public transport fare"),
    ("car_parking_fee_chf", "Car parking fee"),
    ("flat_price_per_ride_chf", "Flat price per ride"),
)
OPTIONS_FIELD = "max_displayed_options"
# The optional amount: checked only when it is set, so a null adds no result.
INTERMODAL_NAME = "Integrated bike + public transport fare"


@dataclass(frozen=True)
class PricingRuleResult:
    rule: str
    passed: bool
    field: str
    value: Number
    message: str


class PricingRuleBroken(DomainError):
    def __init__(self, failures: Sequence[PricingRuleResult]) -> None:
        self.failures = tuple(failures)
        super().__init__(f"{len(self.failures)} rule(s) of the pricing draft are broken.")


def _shown(value: Number) -> str:
    return str(int(value)) if float(value).is_integer() else str(value)


def check_pricing_rules(goals: PricingGoals) -> list[PricingRuleResult]:
    values = goals.as_dict()
    results = [
        PricingRuleResult(
            f"{field}_zero_or_more",
            values[field] >= 0,
            field,
            values[field],
            f"{name} must be 0 or more: now {_shown(values[field])}",
        )
        for field, name in AMOUNT_NAMES
    ]
    options = values[OPTIONS_FIELD]
    results.append(
        PricingRuleResult(
            "options_shown_at_least_1",
            options >= 1,
            OPTIONS_FIELD,
            options,
            f"Bike options shown per hub pair must be at least 1: now {_shown(options)}",
        )
    )
    intermodal = goals.pt_fare_intermodal_chf
    if intermodal is not None:
        results.append(
            PricingRuleResult(
                f"{INTERMODAL_FARE}_zero_or_more",
                intermodal >= 0,
                INTERMODAL_FARE,
                intermodal,
                f"{INTERMODAL_NAME} must be 0 or more: now {_shown(intermodal)}",
            )
        )
    return results
