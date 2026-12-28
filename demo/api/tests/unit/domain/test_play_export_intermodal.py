"""Price against flat on a scenario-2 day: the bike + PT trips pay the integrated fare
(story p5-1, AC12), on the fake city of `test_play_export.py`."""

from collections.abc import Sequence
from dataclasses import replace

import pytest

from pricing_demo.domain.play_export import ChoiceRead, StepRead
from pricing_demo.domain.play_sets import days_of
from tests.unit.domain.test_play_export import (
    FARE,
    FLAT_CHOICES,
    FLAT_OFFERS,
    FLAT_PRICE,
    MODEL_0800,
    MODEL_OTHER,
    a_document,
    a_set,
    a_step,
    all_days,
    bundle_of,
    value,
)

INTERMODAL = 1.2


def charged(choices: Sequence[ChoiceRead]) -> tuple[ChoiceRead, ...]:
    """The choices as the simulation charges them with the integrated fare set: a bike + PT
    trip pays bike legs x price + the integrated fare, PT alone the PT fare."""
    return tuple(
        replace(item, price_paid_chf=item.price_paid_chf - FARE + INTERMODAL)
        if item.mode == "pt_bike"
        else item
        for item in choices
    )


def intermodal_step(time: str, choices: Sequence[ChoiceRead], offers: Sequence[object]) -> StepRead:
    step = a_step(time, charged(choices), offers)  # type: ignore[arg-type]
    return replace(step, pt_fare_intermodal_chf=INTERMODAL)


def test_price_vs_flat_intermodal() -> None:
    document = a_document()
    document["scenario"] = 2
    document["fixed_goals"]["pt_fare_intermodal_chf"] = INTERMODAL
    play_set = a_set(document)
    times = list(play_set.day.levels)
    model = {
        day.id: {
            time: intermodal_step(time, *(MODEL_0800 if time == "0800" else MODEL_OTHER))
            for time in times
        }
        for day in days_of(play_set)
    }
    flat = {
        day.id: {
            time: replace(
                intermodal_step(time, FLAT_CHOICES, FLAT_OFFERS),
                flat_key="fk-5" if day.id == "city-parking-5" else "fk",
            )
            for time in times
        }
        for day in days_of(play_set)
    }
    days = tuple(
        replace(day, goals={**day.goals, "pt_fare_intermodal_chf": INTERMODAL})
        for day in all_days(play_set, model=model, flat=flat)
    )

    bundle = bundle_of(play_set, days)

    step = bundle.days.days["d1-0"].steps[0]
    assert step is not None
    # 0800: 3 travellers on a1b paid 1 x 1.0 + 1.2, 1 on a2b paid 2 x 0.5 + 1.2. Against the
    # flat price, the integrated fare actually charged is subtracted:
    # ((2.2 - 1 x 2 - 1.2) x 3 + (2.2 - 2 x 2 - 1.2) x 1) / 4 = -1.5.
    assert value(step.price_vs_flat_same_trips_chf) == pytest.approx(-1.5)
    other = bundle.days.days["d1-0"].steps[1]
    assert other is not None
    # 0900: 2 travellers on a1b paid 1.2 + 1.2: 2.4 - 2 - 1.2.
    assert value(other.price_vs_flat_same_trips_chf) == pytest.approx(2.4 - FLAT_PRICE - 1.2)
    # A flat day pays the flat price and the integrated fare: zero against itself.
    flat_day = bundle.days.days["flat"].steps[0]
    assert flat_day is not None
    assert value(flat_day.price_vs_flat_same_trips_chf) == pytest.approx(0.0)
    intermodal = bundle.manifest.city.pt_fare_intermodal_chf
    assert intermodal is not None
    assert value(intermodal) == INTERMODAL
