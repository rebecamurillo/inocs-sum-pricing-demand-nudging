"""The export's traveller's pair, geometry and who pays more or less, on the hand-built fake city of
`test_play_export.py` with hand-computed values (CAP-3, story p2-3)."""

import math
from collections.abc import Mapping, Sequence
from dataclasses import replace
from typing import Any

import pytest

from pricing_demo.domain import play_export
from pricing_demo.domain.play_bundle import (
    Figure,
    HubPays,
    NotSeparable,
    PairBlock,
    PlayBundle,
    Route,
    StopPair,
    TravellerStop,
)
from pricing_demo.domain.play_export import (
    FLAT_DAY_ID,
    MINUTES_SAVED_RULE,
    CityRead,
    DayRead,
    InstanceKeysDiffer,
    NoTravellerPair,
    StepRead,
    TippingRead,
    TripKeyNotUnique,
    build_bundle,
    check_one_instance_per_step,
    pair_block,
    trip_key,
)
from pricing_demo.domain.play_sets import days_of
from pricing_demo.domain.read_model import RouteOptionRow
from pricing_demo.domain.tipping_prices import TIPPING_PRICE_RULE
from tests.unit.domain.test_play_export import (
    DEFAULT_GOALS,
    FLAT_OFFERS,
    FLAT_PRICE,
    OPTIONS,
    RULE,
    a_city,
    a_set,
    a_step,
    all_days,
    bundle_of,
    choice,
    flat_step,
    inputs_of,
    leg,
    model_step,
    offer,
    option,
)

TIMES = ("0800", "0900", "1000")
H12 = StopPair("H1", "H2", "Gare", "Plainpalais")
A2B_KEY = "BICYCLE:Gare>Gare Est|BUS:Gare Est>Rive|BICYCLE:Rive>Plainpalais"


def value(figure: Figure) -> float | int | None:
    return figure.value


def with_model(
    days: Sequence[DayRead], day_id: str, steps: Mapping[str, StepRead | None]
) -> tuple[DayRead, ...]:
    return tuple(
        replace(day, model={**day.model, **steps}) if day.day.id == day_id else day for day in days
    )


def hubs_of(bundle: PlayBundle, day_id: str) -> Mapping[str, HubPays]:
    found = bundle.who_pays.days[day_id]
    assert not isinstance(found, NotSeparable)
    return found


def city_with(options: Sequence[RouteOptionRow], times: Sequence[str] = TIMES) -> CityRead:
    return a_city(list(times), options)


def replaced(arc_id: str, **changes: Any) -> tuple[RouteOptionRow, ...]:
    return tuple(replace(item, **changes) if item.arc_id == arc_id else item for item in OPTIONS)


# -- the traveller's pair -------------------------------------------------------------------


def test_traveller_pair_rule() -> None:
    play_set = a_set()
    bundle = bundle_of(play_set, all_days(play_set))
    # Only H1→H2 has all three modes and a carried bike + PT trip at 0800.
    assert (bundle.pairs.traveller.origin_hub, bundle.pairs.traveller.destination_hub) == (
        "H1",
        "H2",
    )

    # H2→H3 carried on as many days of the board (both cells) and more travellers on the flat
    # day: it wins.
    carried = a_step(
        "0800", (choice("a1b", 1, 1.0), choice("b1b", 2, 1.5)), (offer("a1b", 1), offer("b1b", 1.5))
    )
    busy = a_step("0800", (choice("b2", 9), choice("a3", 1)), FLAT_OFFERS)
    flat = {
        day.id: {"0800": busy, "0900": flat_step("0900"), "1000": flat_step("1000")}
        for day in days_of(play_set)
        if day.id != "city-parking-5"
    }

    def on_both_cells(days: Sequence[DayRead]) -> tuple[DayRead, ...]:
        return with_model(with_model(days, "d1-0", {"0800": carried}), "d1-8", {"0800": carried})

    days = on_both_cells(all_days(play_set, flat=flat))
    other = bundle_of(play_set, days)
    assert (other.pairs.traveller.origin_hub, other.pairs.traveller.destination_hub) == (
        "H2",
        "H3",
    )
    offers = other.pairs.traveller.days["d1-0"]["0800"].offers
    assert [item.arc_id for item in offers] == ["b1b"]
    # A tie on the flat day goes by hub name: Gare before Plainpalais.
    even = a_step("0800", (choice("b2", 3), choice("a3", 3)), FLAT_OFFERS)
    flat_even = {day_id: {**steps, "0800": even} for day_id, steps in flat.items()}
    tied = on_both_cells(all_days(play_set, flat=flat_even))
    assert bundle_of(play_set, tied).pairs.traveller.origin_hub == "H1"
    # Carried on one cell only, H2→H3 is no longer the pair: H1→H2 is carried on both.
    one_cell = with_model(all_days(play_set, flat=flat), "d1-0", {"0800": carried})
    assert bundle_of(play_set, one_cell).pairs.traveller.origin_hub == "H1"


def test_worked_example_pair() -> None:
    play_set = a_set()
    bundle = bundle_of(play_set, all_days(play_set))

    assert bundle.pairs.worked_example == bundle.pairs.traveller
    assert bundle.pairs.worked_example.origin_hub == "H1"
    assert bundle.pairs.worked_example.destination_hub == "H2"


def test_traveller_pair_counts_flat_day() -> None:
    play_set = a_set()
    # H2→H3 carries 9 travellers under the model in both cells, as many days of the board as
    # H1→H2, and its own flat day (that of city-parking-5) is full of H2→H3 travellers; the flat
    # day `flat` has more on H1→H2.
    many = a_step(
        "0800",
        (choice("a1b", 1, 1.0), choice("b1b", 9, 1.5)),
        (offer("a1b", 1.0), offer("b1b", 1.5)),
    )
    busy_elsewhere = a_step("0800", (choice("b2", 50),), FLAT_OFFERS, flat_key="fk-5")
    flat = {
        "city-parking-5": {
            "0800": busy_elsewhere,
            "0900": flat_step("0900", "fk-5"),
            "1000": flat_step("1000", "fk-5"),
        }
    }
    days = with_model(
        with_model(all_days(play_set, flat=flat), "d1-0", {"0800": many}), "d1-8", {"0800": many}
    )

    bundle = bundle_of(play_set, days)

    assert bundle.days.days["d1-0"].steps[0] is not None
    assert (bundle.pairs.traveller.origin_hub, bundle.pairs.traveller.destination_hub) == (
        "H1",
        "H2",
    )


def test_no_traveller_pair() -> None:
    play_set = a_set()
    # Only H1→H3, which has no car option, carries a bike + PT trip at 0800.
    only_h13 = a_step("0800", (choice("d1b", 5, 1.0),), (offer("d1b", 1.0),))
    days = tuple(replace(day, model={**day.model, "0800": only_h13}) for day in all_days(play_set))

    with pytest.raises(NoTravellerPair) as caught:
        build_bundle(inputs_of(play_set, days))

    assert caught.value.step == "0800"
    assert "0800" in str(caught.value)


def test_traveller_pair_equals_manifest_stop(monkeypatch: pytest.MonkeyPatch) -> None:
    play_set = a_set()
    bundle = bundle_of(play_set, all_days(play_set))
    stop = bundle.manifest.stops[0]
    assert isinstance(stop, TravellerStop)
    assert (bundle.pairs.traveller.origin_hub, bundle.pairs.traveller.destination_hub) == (
        stop.pair.origin_hub,
        stop.pair.destination_hub,
    )

    # One implementation: whatever `traveller_pair` returns is the stop's pair and pairs.json's.
    chosen = StopPair("H2", "H3", "Plainpalais", "Rive")
    calls: list[str] = []

    def fake(step: str, *_: object) -> StopPair:
        calls.append(step)
        return chosen

    monkeypatch.setattr(play_export, "traveller_pair", fake)
    other = bundle_of(play_set, all_days(play_set))
    other_stop = other.manifest.stops[0]
    assert isinstance(other_stop, TravellerStop)
    assert other_stop.pair == chosen
    assert (other.pairs.traveller.origin_hub, other.pairs.traveller.destination_hub) == ("H2", "H3")
    assert calls == ["0800"]


# -- offers and split -----------------------------------------------------------------------


def test_offer_status_and_split() -> None:
    play_set = a_set()
    # 0800: a1b offered and carried (3), a2b offered to nobody. 0900: only a1b offered, so a2b
    # is not offered.
    nobody = a_step(
        "0800",
        (choice("a1b", 3, 1.0), choice("a2b", 0, 0.5), choice("a3", 4), choice("c1", 1)),
        (offer("a1b", 1.0), offer("a2b", 0.5)),
    )
    tipping = (TippingRead("a1b", 0.4, "pt_only"), TippingRead("a2b", None, "car"))
    model = {
        "d1-0": {
            "0800": replace(nobody, tipping=tipping),
            "0900": model_step("0900"),
            "1000": model_step("1000"),
        }
    }
    bundle = bundle_of(play_set, all_days(play_set, model=model))

    block = bundle.pairs.traveller
    at_8 = block.days["d1-0"]["0800"]
    assert [(item.arc_id, item.status) for item in at_8.offers] == [
        ("a1b", "carried"),
        ("a2b", "offered_nobody"),
    ]
    first, second = at_8.offers
    assert first.bike_price_chf == Figure(1.0, "model")
    assert first.tipping_price_chf == Figure(0.4, "model", TIPPING_PRICE_RULE)
    assert first.best_other == "pt_only"
    # A null tipping price is a gap; its best other option is still copied.
    assert second.tipping_price_chf == Figure(None, "model", TIPPING_PRICE_RULE)
    assert second.best_other == "car"
    assert second.bike_price_chf == Figure(0.5, "model")
    # Every option of the pair, in mode order: travellers on the day and on its flat day `flat`
    # (FLAT_CHOICES: a1b 2, a3 5, c1 3).
    assert [
        (item.arc_id, item.mode, value(item.travellers), value(item.travellers_flat))
        for item in at_8.split
    ] == [
        ("a1b", "pt_bike", 3, 2),
        ("a2b", "pt_bike", 0, 0),
        ("a3", "pt_only", 4, 5),
        ("c1", "car", 1, 3),
    ]
    assert at_8.split[0].travellers == Figure(3, "simulation", RULE)

    at_9 = block.days["d1-0"]["0900"]
    assert [(item.arc_id, item.status) for item in at_9.offers] == [
        ("a1b", "carried"),
        ("a2b", "not_offered"),
    ]
    absent = at_9.offers[1]
    assert absent.bike_price_chf == Figure(None, "model")
    assert absent.tipping_price_chf == Figure(None, "model", TIPPING_PRICE_RULE)
    assert absent.best_other is None
    assert absent.minutes_saved_vs_best_other == Figure(None, "demonstrator", MINUTES_SAVED_RULE)

    # city-parking-5 is compared with its own flat day.
    assert bundle.days.days["city-parking-5"].flat_day_id == "flat-city-parking-5"
    parking = block.days["city-parking-5"]["0800"]
    assert [value(item.travellers_flat) for item in parking.split] == [2, 0, 5, 3]
    # Under the flat price the offer's price is a Lab input.
    flat_offers = block.days[FLAT_DAY_ID]["0800"].offers
    assert [(item.arc_id, item.status) for item in flat_offers] == [
        ("a1b", "carried"),
        ("a2b", "offered_nobody"),
    ]
    assert flat_offers[0].bike_price_chf == Figure(FLAT_PRICE, "lab_input")

    # A null flat step gives a gap against flat, never 0.
    missing = {"0800": None, "0900": flat_step("0900"), "1000": flat_step("1000")}
    flat = {day.id: missing for day in days_of(play_set) if day.id != "city-parking-5"}
    gaps = bundle_of(play_set, all_days(play_set, flat=flat))
    split = gaps.pairs.traveller.days["d1-0"]["0800"].split
    assert {item.travellers_flat for item in split} == {Figure(None, "simulation", RULE)}
    assert "0800" not in gaps.pairs.traveller.days[FLAT_DAY_ID]


def test_flat_day_split_and_who_pays_self() -> None:
    play_set = a_set()
    bundle = bundle_of(play_set, all_days(play_set))

    for flat_id in (FLAT_DAY_ID, "flat-city-parking-5"):
        for step in bundle.pairs.traveller.days[flat_id].values():
            assert step.split
            for item in step.split:
                assert item.travellers == item.travellers_flat
        assert bundle.who_pays.days[flat_id] == NotSeparable(True)
    split = bundle.pairs.traveller.days[FLAT_DAY_ID]["0800"].split
    assert [value(item.travellers) for item in split] == [2, 0, 5, 3]


def test_pairs_cover_flat_days() -> None:
    play_set = a_set()
    bundle = bundle_of(play_set, all_days(play_set))

    day_ids = list(bundle.days.days)
    assert "flat-city-parking-5" in day_ids
    for block in (bundle.pairs.traveller, bundle.pairs.worked_example):
        assert list(block.days) == day_ids
        for day_id in day_ids:
            assert list(block.days[day_id]) == list(TIMES)
            assert [item.arc_id for item in block.days[day_id]["0800"].offers] == ["a1b", "a2b"]


# -- the joins ------------------------------------------------------------------------------


def test_offer_ids_join_geometry() -> None:
    play_set = a_set()
    # a1b takes 20 minutes; the PT alone options 26 (a3) and 11 (a3x) minutes; the car c1 21
    # (16 + 5 minutes to park); a2b 16. At 1000 the city's a1b has another arc id, r1b.
    faster_pt = replace(option("a3x", ("H1", "H2"), "pt_only"), total_travel_time_s=600)
    base = [
        *(
            replace(item, total_travel_time_s=1140)
            if item.arc_id == "a1b"
            else replace(item, total_travel_time_s=1500)
            if item.arc_id == "a3"
            else item
            for item in OPTIONS
        ),
        faster_pt,
    ]
    renamed = [replace(item, arc_id="r1b") if item.arc_id == "a1b" else item for item in base]
    city = replace(
        a_city(list(TIMES), base),
        route_options={"0800": tuple(base), "0900": tuple(base), "1000": tuple(renamed)},
    )
    tipping = (TippingRead("a1b", 0.4, "pt_only"), TippingRead("a2b", 0.1, "car"))
    model = {
        "d1-0": {
            "0800": replace(model_step("0800"), tipping=tipping),
            "0900": replace(model_step("0900"), tipping=(TippingRead("a1b", None, None),)),
            "1000": model_step("1000"),
        }
    }
    bundle = bundle_of(play_set, all_days(play_set, model=model), city=city)

    block = bundle.pairs.traveller
    a1b, a2b = block.days["d1-0"]["0800"].offers
    assert a1b.trip_key == "BICYCLE:Gare>Plainpalais"
    assert a2b.trip_key == A2B_KEY
    assert a1b.minutes == Figure(20.0, "lab_input")
    # The fastest PT alone option (a3x, 11 minutes) minus the offer's 20 minutes.
    assert a1b.minutes_saved_vs_best_other == Figure(-9.0, "demonstrator", MINUTES_SAVED_RULE)
    # The car c1 (21 minutes) minus a2b's 16.
    assert value(a2b.minutes_saved_vs_best_other) == pytest.approx(5.0)
    # No best other option: a gap.
    at_9 = block.days["d1-0"]["0900"].offers[0]
    assert at_9.minutes_saved_vs_best_other == Figure(None, "demonstrator", MINUTES_SAVED_RULE)
    # The same legs give the same trip key at every step, whatever the arc id.
    at_10 = block.days["d1-0"]["1000"].offers
    assert [(item.arc_id, item.trip_key) for item in at_10] == [
        ("a2b", A2B_KEY),
        ("r1b", "BICYCLE:Gare>Plainpalais"),
    ]
    assert at_9.trip_key == a1b.trip_key
    assert trip_key(a2b.legs) == A2B_KEY
    # The other options of the pair, every one of its mode, at each step.
    modes = block.steps["0800"]
    assert [(item.arc_id, value(item.minutes), value(item.cost_chf)) for item in modes.pt_only] == [
        ("a3", 26.0, DEFAULT_GOALS["pt_fare_chf"]),
        ("a3x", 11.0, DEFAULT_GOALS["pt_fare_chf"]),
    ]
    assert [(item.arc_id, value(item.minutes), value(item.cost_chf)) for item in modes.car] == [
        ("c1", 21.0, 1.4)
    ]
    assert modes.car[0].cost_chf.producer == "lab_input"
    assert list(block.steps) == list(TIMES)

    # Every arc id of pairs.json and of every day file has its key in geometry.json.
    keys: set[str] = set()
    for blocked in (bundle.pairs.traveller, bundle.pairs.worked_example):
        for steps in blocked.days.values():
            for time, step in steps.items():
                keys |= {f"{time}/{item.arc_id}" for item in step.offers}
                keys |= {f"{time}/{item.arc_id}" for item in step.split}
        for time, others in blocked.steps.items():
            keys |= {f"{time}/{item.arc_id}" for item in (*others.pt_only, *others.car)}
    for day_file in bundle.day_files.values():
        for file_step in day_file.steps:
            if file_step is not None:
                keys |= {
                    f"{file_step.time}/{item.arc_id}"
                    for pair in file_step.pairs
                    for item in pair.offers
                }
    assert "1000/a1b" in keys
    assert "1000/r1b" in keys
    assert keys <= set(bundle.geometry.routes)
    # The day files' a1b at 1000 is no option of the city's: its key exists, with no polyline.
    assert bundle.geometry.routes["1000/a1b"] == Route("pt_bike", ())


def test_geometry_key_unambiguous() -> None:
    play_set = a_set()
    days = all_days(play_set)

    # Two days whose stored steps at 0800 come from different instances.
    keyed = with_model(days, "d1-0", {"0800": replace(model_step("0800"), instance_key="i-a")})
    keyed = with_model(keyed, "d1-8", {"0800": replace(model_step("0800"), instance_key="i-b")})
    with pytest.raises(InstanceKeysDiffer) as caught:
        build_bundle(inputs_of(play_set, keyed))
    assert (caught.value.day_a, caught.value.day_b, caught.value.step) == ("d1-0", "d1-8", "0800")
    for part in ("d1-0", "d1-8", "0800"):
        assert part in str(caught.value)
    # The flat steps count too; a step without a key is not compared.
    flat_keyed = tuple(
        replace(
            day,
            flat={**day.flat, "0900": replace(flat_step("0900"), instance_key=f"i-{day.day.id}")},
        )
        if day.day.id in ("model-default", "city-parking-5")
        else day
        for day in days
    )
    with pytest.raises(InstanceKeysDiffer) as flat_caught:
        check_one_instance_per_step(flat_keyed)
    assert (flat_caught.value.day_a, flat_caught.value.day_b) == ("model-default", "city-parking-5")
    same = tuple(
        replace(day, model={t: replace(model_step(t), instance_key=f"i-{t}") for t in TIMES})
        for day in days
    )
    check_one_instance_per_step(same)


# -- options of one pair and step with the same legs ----------------------------------------

SAME_LEGS = (leg("BICYCLE", "Gare", "Plainpalais"),)
A1B_KEY = "BICYCLE:Gare>Plainpalais"


def offers_at(bundle: PlayBundle, day_id: str, time: str) -> list[tuple[str, str]]:
    return [
        (item.arc_id, item.trip_key) for item in bundle.pairs.traveller.days[day_id][time].offers
    ]


def test_options_with_the_same_legs_and_another_duration_get_a_numbered_key() -> None:
    play_set = a_set()
    days = all_days(play_set)
    # a2b makes a1b's trip in 20 minutes instead of 15: the same legs, another trip.
    slower = replaced("a2b", legs=SAME_LEGS, total_travel_time_s=1200)

    bundle = bundle_of(play_set, days, city=city_with(slower))

    # The faster one keeps the key of its legs; every day and its flat day name them alike.
    for day_id in ("d1-0", "d1-8", "model-default", "city-parking-5", "flat"):
        for time in TIMES:
            assert offers_at(bundle, day_id, time) == [("a1b", A1B_KEY), ("a2b", f"{A1B_KEY}#2")]

    # The order is the options' own (duration first), not their ids: with a1b the slower one,
    # a2b has the bare key. A third twin, slower still, is #3.
    seconds = {"a1b": 1500, "a2b": 900, "a0b": 1800}
    other = tuple(
        replace(item, legs=SAME_LEGS, total_travel_time_s=seconds[item.arc_id])
        if item.arc_id in seconds
        else item
        for item in (*OPTIONS, option("a0b", ("H1", "H2"), "pt_bike", 1))
    )
    reordered = bundle_of(play_set, days, city=city_with(other))
    assert offers_at(reordered, "d1-0", "0800") == [
        ("a0b", f"{A1B_KEY}#3"),
        ("a1b", f"{A1B_KEY}#2"),
        ("a2b", A1B_KEY),
    ]
    # An option without a twin keeps its key.
    plain = bundle_of(play_set, days)
    assert offers_at(plain, "d1-0", "0800") == [("a1b", A1B_KEY), ("a2b", A2B_KEY)]


def test_options_alike_in_all_that_is_shown_are_one_trip() -> None:
    play_set = a_set()
    days = all_days(play_set)
    # The same legs and the same duration: nothing the visitor sees tells them apart.
    twin = replaced("a2b", legs=SAME_LEGS)

    bundle = bundle_of(play_set, days, city=city_with(twin))

    # Both carried at 0800: the lower id stays. At 0900 only a1b is offered.
    assert offers_at(bundle, "d1-0", "0800") == [("a1b", A1B_KEY)]
    assert offers_at(bundle, "d1-0", "0900") == [("a1b", A1B_KEY)]
    # The split still counts each option's travellers.
    split = bundle.pairs.traveller.days["d1-0"]["0800"].split
    assert [(item.arc_id, value(item.travellers)) for item in split][:2] == [("a1b", 3), ("a2b", 1)]

    # The one that is offered stays, before the one that is not; carried before offered.
    only_a2b = a_step("0800", (choice("a2b", 2, 0.5), choice("a3", 4)), (offer("a2b", 0.5),))
    offered = bundle_of(
        play_set, with_model(days, "d1-0", {"0800": only_a2b}), city=city_with(twin)
    )
    (kept,) = offered.pairs.traveller.days["d1-0"]["0800"].offers
    assert (kept.arc_id, kept.trip_key, kept.status) == ("a2b", A1B_KEY, "carried")
    assert offers_at(offered, "d1-8", "0800") == [("a1b", A1B_KEY)]

    # Two options without legs and of one duration are one trip too, with the empty key.
    legless = tuple(
        replace(item, legs=()) if item.arc_id in ("a1b", "a2b") else item for item in OPTIONS
    )
    bare = bundle_of(play_set, days, city=city_with(legless))
    assert offers_at(bare, "d1-0", "0800") == [("a1b", "")]


def test_a_numbered_key_that_meets_another_option_s_key_is_refused() -> None:
    play_set = a_set()
    days = all_days(play_set)
    # A stop named "Plainpalais#2" gives a third option the key the second twin gets.
    clash = (
        *replaced("a2b", legs=SAME_LEGS, total_travel_time_s=1200),
        option("a9b", ("H1", "H2"), "pt_bike", 1, legs=(leg("BICYCLE", "Gare", "Plainpalais#2"),)),
    )

    with pytest.raises(TripKeyNotUnique) as caught:
        build_bundle(inputs_of(play_set, days, city=city_with(clash)))

    found = caught.value
    assert (found.step, found.origin_hub, found.destination_hub, found.trip_key) == (
        "0800",
        "H1",
        "H2",
        f"{A1B_KEY}#2",
    )
    for part in ("0800", "H1", "H2", f"{A1B_KEY}#2"):
        assert part in str(found)


# -- geometry -------------------------------------------------------------------------------


def test_geometry_simplified() -> None:
    play_set = a_set()
    # Two legs; the middle points lie on the line between their neighbours and are dropped; the
    # bend at 46.205 is about 77 m east of the straight line and is kept.
    stored = [
        {
            "leg_idx": 0,
            "geometry": [[46.21, 6.142], [46.2075, 6.1425], [46.205, 6.143]],
        },
        {"leg_idx": 1, "geometry": [[46.205, 6.143], [46.2015, 6.1425], [46.198, 6.142]]},
    ]
    # A point 1e-6 degree (about 0.1 m) off the line is dropped.
    straight = [{"leg_idx": 0, "geometry": [[46.2, 6.14], [46.201, 6.140001], [46.202, 6.14]]}]
    options = tuple(
        replace(item, geometry=stored)
        if item.arc_id == "a1b"
        else replace(item, geometry=straight)
        if item.arc_id == "c2"
        else item
        for item in OPTIONS
    )
    bundle = bundle_of(play_set, all_days(play_set), city=city_with(options))

    routes = bundle.geometry.routes
    assert routes["0800/a1b"] == Route(
        "pt_bike", ((46.21, 6.142), (46.205, 6.143), (46.198, 6.142))
    )
    assert routes["0800/c2"] == Route("car", ((46.2, 6.14), (46.202, 6.14)))
    # The PT alone and car options of every pair at every step, with or without a stored line.
    for time in TIMES:
        for arc_id in ("a3", "b2", "d2"):
            assert routes[f"{time}/{arc_id}"] == Route("pt_only", ())
        assert routes[f"{time}/c1"].mode == "car"
    # Offers of other pairs in the day files are keyed too.
    assert routes["0800/b1b"] == Route("pt_bike", ())
    assert list(routes) == sorted(routes)


# -- who pays -------------------------------------------------------------------------------


def test_who_pays() -> None:
    play_set = a_set()
    # d1-0. 0800: a1b 3 x (1.0 + 2 - 1 x 2 - 2 = -1), a2b 1 x (2 x 0.5 + 2 - 2 x 2 - 2 = -3) from
    # H1; b1b 2 x (3.0 + 2 - 2 - 2 = +1) from H2. 0900: a1b 2 x (2.5 + 2 - 2 - 2 = +0.5). 1000:
    # a1b 2 x (1.2 + 2 - 2 - 2 = -0.8).
    at_8 = a_step(
        "0800",
        (choice("a1b", 3, 1.0), choice("a2b", 1, 0.5), choice("b1b", 2, 3.0)),
        (offer("a1b", 1.0), offer("a2b", 0.5), offer("b1b", 3.0)),
    )
    at_9 = a_step("0900", (choice("a1b", 2, 2.5), choice("a3", 3)), (offer("a1b", 2.5),))
    # d1-8: every carried trip at the flat price.
    even = {t: a_step(t, (choice("a1b", 2, FLAT_PRICE),), (offer("a1b", 2.0),)) for t in TIMES}
    model = {"d1-0": {"0800": at_8, "0900": at_9, "1000": model_step("1000")}, "d1-8": even}
    bundle = bundle_of(play_set, all_days(play_set, model=model))

    hubs = hubs_of(bundle, "d1-0")
    assert list(hubs) == ["H1", "H2"]
    h1, h2 = hubs["H1"], hubs["H2"]
    assert h1.name == "Gare"
    # (3 x -1 + 1 x -3 + 2 x 0.5 + 2 x -0.8) / 8.
    assert value(h1.mean_diff_vs_flat_chf) == pytest.approx(-6.6 / 8)
    assert (value(h1.pay_more), value(h1.pay_less)) == (2, 6)
    assert h1.mean_diff_vs_flat_chf == Figure(h1.mean_diff_vs_flat_chf.value, "simulation", RULE)
    assert h2.name == "Plainpalais"
    assert value(h2.mean_diff_vs_flat_chf) == pytest.approx(1.0)
    assert (value(h2.pay_more), value(h2.pay_less)) == (2, 0)
    assert h2.pay_more == Figure(2, "simulation", RULE)
    assert bundle.who_pays.days["d1-8"] == NotSeparable(True)
    assert list(bundle.who_pays.days) == list(bundle.days.days)


def test_who_pays_boundary() -> None:
    play_set = a_set()
    no_bike = {t: a_step(t, (choice("a3", 3),), ()) for t in ("0900", "1000")}
    # +0.05 from H1 (a1b at 2.05) and -0.05 from H2 (b1b at 1.95): both within.
    within = a_step(
        "0800",
        (choice("a1b", 1, 2.05), choice("b1b", 1, 1.95)),
        (offer("a1b", 2.05), offer("b1b", 1.95)),
    )
    # H1 at +0.05 and H2 at +0.5: separable, both listed.
    apart = a_step(
        "0800",
        (choice("a1b", 1, 2.05), choice("b1b", 1, 2.5)),
        (offer("a1b", 2.05), offer("b1b", 2.5)),
    )
    # H2 carries nobody: it is left out.
    alone = a_step(
        "0800",
        (choice("a1b", 1, 2.5), choice("b1b", 0, 1.0)),
        (offer("a1b", 2.5), offer("b1b", 1.0)),
    )
    model = {
        "d1-8": {"0800": within, **no_bike},
        "d1-0": {"0800": apart, **no_bike},
        "model-default": {"0800": alone, **no_bike},
    }
    bundle = bundle_of(play_set, all_days(play_set, model=model))

    assert bundle.who_pays.days["d1-8"] == NotSeparable(True)
    hubs = hubs_of(bundle, "d1-0")
    assert value(hubs["H1"].mean_diff_vs_flat_chf) == pytest.approx(0.05)
    assert value(hubs["H2"].mean_diff_vs_flat_chf) == pytest.approx(0.5)
    lone = hubs_of(bundle, "model-default")
    assert list(lone) == ["H1"]
    assert value(lone["H1"].pay_more) == 1


def test_who_pays_over_steps_present() -> None:
    play_set = a_set()
    missing = {"0800": flat_step("0800"), "0900": None, "1000": flat_step("1000")}
    flat = {day.id: missing for day in days_of(play_set) if day.id != "city-parking-5"}
    # 0900 is present in d1-0 but null in its flat day, and pays more there: it is not counted.
    dear = a_step("0900", (choice("a1b", 2, 2.5), choice("a3", 3)), (offer("a1b", 2.5),))
    model = {"d1-0": {"0800": model_step("0800"), "0900": dear, "1000": model_step("1000")}}
    bundle = bundle_of(play_set, all_days(play_set, model=model, flat=flat))

    day = bundle.days.days["d1-0"]
    assert day.totals.steps_present == ("0800", "1000")
    h1 = hubs_of(bundle, "d1-0")["H1"]
    # 0800: 3 x -1 + 1 x -3; 1000: 2 x -0.8; over 6 travellers.
    assert value(h1.mean_diff_vs_flat_chf) == pytest.approx(-7.6 / 6)
    assert (value(h1.pay_more), value(h1.pay_less)) == (0, 6)
    # The same per-trip difference as price_vs_flat_same_trips_chf at a step.
    first = day.steps[0]
    assert first is not None
    assert value(first.price_vs_flat_same_trips_chf) == pytest.approx(-6 / 4)


# -- branches -------------------------------------------------------------------------------


def test_who_pays_counts_a_trip_at_the_flat_price_as_neither() -> None:
    play_set = a_set()
    # H1's trip pays the flat price one float step high (as a sum of prices may); H2's +0.5.
    at_flat = replace(
        choice("a1b", 1, FLAT_PRICE), price_paid_chf=math.nextafter(2 * FLAT_PRICE, math.inf)
    )
    step = a_step(
        "0800",
        (at_flat, choice("b1b", 1, FLAT_PRICE + 0.5)),
        (offer("a1b", FLAT_PRICE), offer("b1b", FLAT_PRICE + 0.5)),
    )
    no_bike = {t: a_step(t, (choice("a3", 3),), ()) for t in ("0900", "1000")}
    bundle = bundle_of(play_set, all_days(play_set, model={"d1-0": {"0800": step, **no_bike}}))

    h1 = hubs_of(bundle, "d1-0")["H1"]
    assert (value(h1.pay_more), value(h1.pay_less)) == (0, 0)


def test_pair_block_without_an_option_of_the_best_other_mode() -> None:
    no_car = tuple(item for item in OPTIONS if item.arc_id != "c1")
    city = city_with(no_car, ("0800",))
    step = replace(model_step("0800"), tipping=(TippingRead("a1b", 0.3, "car"),))
    flat = flat_step("0800")
    block = pair_block(
        H12,
        {"d1-0": {"0800": step}, FLAT_DAY_ID: {"0800": flat}},
        {"d1-0": FLAT_DAY_ID},
        city,
        DEFAULT_GOALS,
        [FLAT_DAY_ID],
        RULE,
    )

    offers = block.days["d1-0"]["0800"].offers
    assert offers[0].best_other == "car"
    assert offers[0].minutes_saved_vs_best_other == Figure(None, "demonstrator", MINUTES_SAVED_RULE)
    assert block.steps["0800"].car == ()
    assert [item.arc_id for item in block.steps["0800"].pt_only] == ["a3"]


def test_a_car_without_a_stored_cost_has_a_gap() -> None:
    play_set = a_set()
    bundle = bundle_of(
        play_set, all_days(play_set), city=city_with(replaced("c1", car_cost_chf=None))
    )

    assert bundle.pairs.traveller.steps["0800"].car[0].cost_chf == Figure(None, "lab_input")


def test_no_traveller_step_leaves_the_pair_blocks_empty() -> None:
    play_set = a_set()
    days = all_days(play_set, model={"model-default": dict.fromkeys(TIMES)})

    bundle = bundle_of(play_set, days)

    assert bundle.manifest.stops == ()
    assert bundle.pairs.traveller == PairBlock(
        "", "", {day_id: {} for day_id in bundle.days.days}, {}
    )
    assert bundle.who_pays.days["model-default"] == NotSeparable(True)
    assert bundle.geometry.routes
