"""The day's figures, computed on read from the slot summaries (ARCHITECTURE.md § 6.2). Pure:
no I/O.

Only a `summarised` slot enters a figure: a slot not summarised, not priced or running again
is absent from every sum and from n (I-4, I-5). Every mean is weighted by the model's bike
rides Σ k·q of each slot, never a mean of slot means; a value that is null adds nothing to a
sum, a minimum or a maximum. Each figure carries `runs` = n, the number of slots in it, which
the label "computed by the demonstrator from {n} independent runs" reads. Stations empty or
full are per slot only: no day figure of them exists (AC-7).
"""

from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from typing import Literal

from pricing_demo.domain.derived_result import MODES
from pricing_demo.domain.numbers import NumberGroup, NumberSource, OptionalNumber
from pricing_demo.domain.slot_summary import (
    ADVANCED_NUMBERS,
    PRICE_EQUALITY,
    SCHEMES,
    SlotOption,
    SlotSummary,
)

# A slot's state on the day: its reading (h3-1), or a re-run of it queued or running.
DaySlotState = Literal[
    "summarised", "not_summarised", "not_priced", "waiting_again", "running_again"
]
DaySlot = tuple[str, DaySlotState, SlotSummary | None]

MODEL_PRICES, FLAT = SCHEMES
CAR = "car"
POINTS = 100.0


@dataclass(frozen=True)
class DayNumber:
    """A day figure: an `OptionalNumber` with `runs`, the number of slots in it."""

    value: float | int | None
    unit: str
    source: NumberSource
    group: NumberGroup
    runs: int


@dataclass(frozen=True)
class FloorGroup:
    """The options offered at the day's lowest price, over the slots whose lowest price it is:
    their count, and the range and median of their stored distances."""

    options: DayNumber
    bike_leg_distance_min: DayNumber
    bike_leg_distance_max: DayNumber
    bike_leg_distance_median: DayNumber
    trip_distance_median: DayNumber


@dataclass(frozen=True)
class DayLowest:
    price: DayNumber
    slot_id: str | None
    option: SlotOption | None
    # Null with the price.
    at_lowest_allowed: bool | None
    floor: FloorGroup | None


@dataclass(frozen=True)
class DayHighest:
    price: DayNumber
    slot_id: str | None
    option: SlotOption | None
    # The offered options at that price over its slots, minus the one shown; null with the price.
    other_options_at_price: DayNumber | None


@dataclass(frozen=True)
class DayModalSplit:
    """Travellers per mode summed over the slots under one price scheme, and the car share."""

    travellers: Mapping[str, DayNumber]
    car_share: DayNumber


@dataclass(frozen=True)
class DayComparison:
    """A simulated figure with the model's prices and with the flat price, and the model's
    figure minus the flat figure."""

    model: DayNumber
    flat: DayNumber
    change: DayNumber


@dataclass(frozen=True)
class SlotFigures:
    """One summarised slot's figures for the charts; stations exist only here."""

    slot_id: str
    bike_price_min: OptionalNumber
    bike_price_max: OptionalNumber
    car_share_flat: OptionalNumber
    car_share_model: OptionalNumber
    car_share_change: OptionalNumber
    stations_empty_model: OptionalNumber
    stations_full_model: OptionalNumber
    stations_empty_flat: OptionalNumber
    stations_full_flat: OptionalNumber


@dataclass(frozen=True)
class DayFigures:
    # The summarised slots.
    runs: int
    mean_bike_price: DayNumber
    mean_bike_leg_distance: DayNumber
    mean_trip_distance: DayNumber
    lowest: DayLowest
    highest: DayHighest
    bike_price_min: DayNumber
    bike_price_max: DayNumber
    modal_split_flat: DayModalSplit
    modal_split_model: DayModalSplit
    car_share_change: DayNumber
    # The simulation rule the modal split, the car-share change and the comparisons ran under.
    rule_name: str
    profit: DayComparison
    ridership: DayComparison
    mean_price_paid: DayComparison
    slots: tuple[SlotFigures, ...]


def _group(name: str) -> NumberGroup:
    return "advanced" if name in ADVANCED_NUMBERS else "headline"


def _day(
    name: str, value: float | int | None, unit: str, source: NumberSource, runs: int
) -> DayNumber:
    return DayNumber(value, unit, source, _group(name), runs)


def _value(summary: SlotSummary, name: str) -> float | int | None:
    found = summary.numbers.get(name)
    return None if found is None else found.value


def _sum(values: Sequence[float | int | None]) -> float | int | None:
    """The sum of the values that are not null; null when none is."""
    present = [item for item in values if item is not None]
    return sum(present) if present else None


def _median(values: Sequence[float | int]) -> float | int | None:
    ordered = sorted(values)
    if not ordered:
        return None
    middle = len(ordered) // 2
    if len(ordered) % 2:
        return ordered[middle]
    return (ordered[middle - 1] + ordered[middle]) / 2


def _weighted(summaries: Sequence[SlotSummary], name: str) -> float | None:
    """Σ rides * the slot's mean / Σ rides, over the slots whose mean is not null; null over no
    ride."""
    total = weight = 0.0
    for item in summaries:
        rides, mean = _value(item, "bike_rides"), _value(item, name)
        if rides is None or mean is None or rides <= 0:
            continue
        total += rides * mean
        weight += rides
    return total / weight if weight else None


def _price(option: SlotOption | None) -> float | None:
    if option is None or option.bike_price.value is None:
        return None
    return float(option.bike_price.value)


def _extreme(
    summaries: Sequence[SlotSummary],
    option_of: Callable[[SlotSummary], SlotOption | None],
    beats: Callable[[float, float], bool],
) -> tuple[float, SlotSummary, list[SlotSummary], int] | None:
    """The extreme price over the slots, the earliest slot that has it (a tie within 1e-9
    keeps the earlier), every slot at that price, and how many slots have a price."""
    priced = [(item, price) for item in summaries if (price := _price(option_of(item))) is not None]
    if not priced:
        return None
    best, best_price = priced[0]
    for item, price in priced[1:]:
        if beats(price, best_price):
            best, best_price = item, price
    at_price = [item for item, price in priced if abs(price - best_price) <= PRICE_EQUALITY]
    return best_price, best, at_price, len(priced)


def _options_at_price(
    summaries: Sequence[SlotSummary], option_of: Callable[[SlotSummary], SlotOption | None]
) -> int:
    total = 0
    for item in summaries:
        option = option_of(item)
        if option is not None and option.options_at_price.value is not None:
            total += int(option.options_at_price.value)
    return total


def _lowest_of(summary: SlotSummary) -> SlotOption | None:
    return summary.lowest_option


def _highest_of(summary: SlotSummary) -> SlotOption | None:
    return summary.highest_option


def _lowest(summaries: Sequence[SlotSummary], lowest_price_allowed: float) -> DayLowest:
    found = _extreme(summaries, _lowest_of, lambda price, best: price < best - PRICE_EQUALITY)
    if found is None:
        return DayLowest(
            _day("lowest_price", None, "chf_per_bike_leg", "model", 0), None, None, None, None
        )
    price, best, at_price, runs = found
    floors = [option for item in at_price for option in item.floor_options]
    bike = [
        item.bike_leg_distance.value for item in floors if item.bike_leg_distance.value is not None
    ]
    trip = [item.trip_distance.value for item in floors if item.trip_distance.value is not None]
    count = len(at_price)
    group = FloorGroup(
        _day("floor_options", _options_at_price(at_price, _lowest_of), "options", "derived", count),
        _day("floor_bike_leg_distance_min", min(bike, default=None), "m", "trip_planner", count),
        _day("floor_bike_leg_distance_max", max(bike, default=None), "m", "trip_planner", count),
        _day("floor_bike_leg_distance_median", _median(bike), "m", "trip_planner", count),
        _day("floor_trip_distance_median", _median(trip), "m", "trip_planner", count),
    )
    return DayLowest(
        _day("lowest_price", price, "chf_per_bike_leg", "model", runs),
        best.slot_id,
        best.lowest_option,
        abs(price - lowest_price_allowed) <= PRICE_EQUALITY,
        group,
    )


def _highest(summaries: Sequence[SlotSummary]) -> DayHighest:
    found = _extreme(summaries, _highest_of, lambda price, best: price > best + PRICE_EQUALITY)
    if found is None:
        return DayHighest(
            _day("highest_price", None, "chf_per_bike_leg", "model", 0), None, None, None
        )
    price, best, at_price, runs = found
    return DayHighest(
        _day("highest_price", price, "chf_per_bike_leg", "model", runs),
        best.slot_id,
        best.highest_option,
        _day(
            "other_options_at_price",
            _options_at_price(at_price, _highest_of) - 1,
            "options",
            "derived",
            len(at_price),
        ),
    )


def _bound(
    summaries: Sequence[SlotSummary], name: str, pick: Callable[[list[float]], float]
) -> DayNumber:
    values = [float(value) for item in summaries if (value := _value(item, name)) is not None]
    return _day(name, pick(values) if values else None, "chf_per_bike_leg", "model", len(values))


def _travellers(summary: SlotSummary, scheme: str) -> dict[str, float | int | None]:
    return {mode: _value(summary, f"{scheme}_travellers_{mode}") for mode in MODES}


def _car_share(travellers: Mapping[str, float | int | None]) -> float | None:
    total = sum(value for value in travellers.values() if value is not None)
    car = travellers.get(CAR)
    return None if car is None or not total else car / total


def _change(
    model: float | int | None, flat: float | int | None, scale: float = 1.0
) -> float | None:
    return None if model is None or flat is None else (model - flat) * scale


def _modal_split(summaries: Sequence[SlotSummary], scheme: str) -> DayModalSplit:
    runs = len(summaries)
    travellers = {
        mode: _day(
            f"{scheme}_travellers_{mode}",
            _sum([_value(item, f"{scheme}_travellers_{mode}") for item in summaries]),
            "travellers",
            "simulation",
            runs,
        )
        for mode in MODES
    }
    share = _car_share({mode: item.value for mode, item in travellers.items()})
    return DayModalSplit(
        travellers, _day(f"{scheme}_car_share", share, "share", "simulation", runs)
    )


def _compared(
    name: str, unit: str, model: float | int | None, flat: float | int | None, runs: int
) -> DayComparison:
    return DayComparison(
        _day(f"{MODEL_PRICES}_{name}", model, unit, "simulation", runs),
        _day(f"{FLAT}_{name}", flat, unit, "simulation", runs),
        _day(f"{name}_change", _change(model, flat), unit, "simulation", runs),
    )


def _summed(summaries: Sequence[SlotSummary], name: str, unit: str) -> DayComparison:
    return _compared(
        name,
        unit,
        _sum([_value(item, f"{MODEL_PRICES}_{name}") for item in summaries]),
        _sum([_value(item, f"{FLAT}_{name}") for item in summaries]),
        len(summaries),
    )


def _price_paid(summaries: Sequence[SlotSummary], scheme: str) -> float | None:
    """Σ revenue / Σ simulated bike rides; null over no simulated ride."""
    revenue = _sum([_value(item, f"{scheme}_revenue") for item in summaries])
    rides = _sum([_value(item, f"{scheme}_bike_rides") for item in summaries])
    return None if revenue is None or not rides else revenue / rides


def _slot_figures(summary: SlotSummary) -> SlotFigures:
    def number(name: str, unit: str, source: NumberSource) -> OptionalNumber:
        found = summary.numbers.get(name)
        return found if found is not None else OptionalNumber(None, unit, source, _group(name))

    flat = _car_share(_travellers(summary, FLAT))
    model = _car_share(_travellers(summary, MODEL_PRICES))
    return SlotFigures(
        summary.slot_id,
        number("bike_price_min", "chf_per_bike_leg", "model"),
        number("bike_price_max", "chf_per_bike_leg", "model"),
        OptionalNumber(flat, "share", "simulation", "headline"),
        OptionalNumber(model, "share", "simulation", "headline"),
        OptionalNumber(_change(model, flat, POINTS), "points", "simulation", "headline"),
        number(f"{MODEL_PRICES}_stations_empty", "stations", "simulation"),
        number(f"{MODEL_PRICES}_stations_full", "stations", "simulation"),
        number(f"{FLAT}_stations_empty", "stations", "simulation"),
        number(f"{FLAT}_stations_full", "stations", "simulation"),
    )


def day_figures(
    slots: Sequence[DaySlot], lowest_price_allowed: float, rule_name: str
) -> DayFigures | None:
    """The day's figures from the `summarised` slots of `slots` (in slot order); None when no
    slot is summarised. `lowest_price_allowed` is the version's goal of the lowest price;
    `rule_name` names the simulation rule the simulated figures ran under."""
    summaries = [
        summary for _, state, summary in slots if state == "summarised" and summary is not None
    ]
    if not summaries:
        return None
    runs = len(summaries)
    flat_split = _modal_split(summaries, FLAT)
    model_split = _modal_split(summaries, MODEL_PRICES)
    return DayFigures(
        runs,
        _day(
            "mean_bike_price",
            _weighted(summaries, "mean_bike_price"),
            "chf_per_bike_leg",
            "derived",
            runs,
        ),
        _day(
            "mean_bike_leg_distance",
            _weighted(summaries, "mean_bike_leg_distance"),
            "m",
            "trip_planner",
            runs,
        ),
        _day(
            "mean_trip_distance",
            _weighted(summaries, "mean_trip_distance"),
            "m",
            "trip_planner",
            runs,
        ),
        _lowest(summaries, lowest_price_allowed),
        _highest(summaries),
        _bound(summaries, "bike_price_min", min),
        _bound(summaries, "bike_price_max", max),
        flat_split,
        model_split,
        _day(
            "car_share_change",
            _change(model_split.car_share.value, flat_split.car_share.value, POINTS),
            "points",
            "simulation",
            runs,
        ),
        rule_name,
        _summed(summaries, "profit", "chf"),
        _summed(summaries, "ridership", "travellers"),
        _compared(
            "mean_price_paid",
            "chf_per_bike_leg",
            _price_paid(summaries, MODEL_PRICES),
            _price_paid(summaries, FLAT),
            runs,
        ),
        tuple(_slot_figures(item) for item in summaries),
    )
