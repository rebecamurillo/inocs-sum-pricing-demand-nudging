"""`QuoteTripDay`: a trip's price at every slot of a pricing version (`/trip-quotes/day`),
over the rig's fakes."""

from collections.abc import Collection, Mapping
from datetime import date
from pathlib import Path

import pytest

from pricing_demo.application.ports.solves import Solves
from pricing_demo.application.ports.trip_reads import TripReads
from pricing_demo.application.use_cases.quote_trip_day import QuoteTripDay, TripDayQuote
from pricing_demo.domain.pricing_versions import PricingVersionNotFound, ResultNotFound
from pricing_demo.domain.read_model import RouteOptionRow
from pricing_demo.domain.solves import SolveRow
from pricing_demo.domain.trip_quotes import MalformedPoint, NoPoint
from tests.support.day_slots import FAILED, TIMES, a_day_run, a_day_with_0900_failed
from tests.support.results import ResultRig
from tests.support.trips import INSTANCE_CHANGES, ROUTE_FAILURES, at, near


@pytest.fixture
def rig(tmp_path: Path) -> ResultRig:
    return ResultRig(tmp_path, route_failures=ROUTE_FAILURES, instance_changes=INSTANCE_CHANGES)


def quote_day(rig: ResultRig) -> QuoteTripDay:
    base = rig.rig
    return QuoteTripDay(rig.lookup, base.pricing, base.solves, rig.trips)


def day(rig: ResultRig, version: str, origin: str | None, destination: str | None) -> TripDayQuote:
    return quote_day(rig).execute(version, origin, destination)


def test_every_slot_of_the_day_comes_in_time_order_with_its_state_and_price(
    rig: ResultRig,
) -> None:
    version = a_day_with_0900_failed(rig)
    goals = rig.rig.pricing.get(version).goals  # type: ignore[union-attr]

    found = day(rig, version, near("H1"), near("H3"))

    assert found.status == "hub_pair"
    assert found.date == date(2025, 3, 10)
    assert [item.slot for item in found.slots] == list(TIMES)
    assert [item.is_last for item in found.slots] == [time == TIMES[-1] for time in TIMES]
    assert [item.state for item in found.slots] == [
        "not_priced" if time == FAILED else "priced" for time in TIMES
    ]
    first = found.slots[0]
    assert first.price is not None
    assert (first.price.unit, first.price.source) == ("chf", "derived")
    assert first.price.value > goals.pt_fare_chf
    failed = found.slots[TIMES.index(FAILED)]
    assert (failed.price, failed.cheapest) == (None, False)
    assert found.origin_hub is not None
    assert found.destination_hub is not None
    assert (found.origin_hub.hub_id, found.destination_hub.hub_id) == ("H1", "H3")


def test_the_price_of_a_slot_is_the_bike_cards_price_at_that_slot(rig: ResultRig) -> None:
    version = a_day_with_0900_failed(rig)

    found = day(rig, version, near("H1"), near("H3"))

    for item in found.slots:
        if item.state != "priced":
            continue
        options = rig.quote.execute(version, item.slot, near("H1"), near("H3")).options
        cheapest = min(option.price.value for option in options if option.mode == "pt_bike")
        assert item.price is not None
        assert item.price.value == pytest.approx(cheapest)


def test_the_slots_at_the_lowest_price_are_all_cheapest(rig: ResultRig) -> None:
    version = a_day_with_0900_failed(rig)

    found = day(rig, version, near("H1"), near("H3"))

    priced = [item for item in found.slots if item.price is not None]
    lowest = min(round(item.price.value, 2) for item in priced if item.price is not None)
    assert [item.cheapest for item in found.slots] == [
        item.price is not None and round(item.price.value, 2) == lowest for item in found.slots
    ]
    assert any(item.cheapest for item in found.slots)


def test_a_pair_without_an_offered_bike_option_is_no_bike_option_at_every_priced_slot(
    rig: ResultRig,
) -> None:
    version = a_day_with_0900_failed(rig)

    found = day(rig, version, near("H5"), near("H1"))

    assert [item.state for item in found.slots] == [
        "not_priced" if time == FAILED else "no_bike_option" for time in TIMES
    ]
    assert not any(item.cheapest or item.price is not None for item in found.slots)


@pytest.mark.parametrize(
    ("origin", "destination"),
    [(near("H1"), near("H6")), (near("H3"), near("H4"))],
    ids=["no_route", "removed_by_quality_check"],
)
def test_a_pair_without_routes_or_removed_by_the_check_reads_no_bike_option(
    rig: ResultRig, origin: str, destination: str
) -> None:
    version = a_day_with_0900_failed(rig)

    found = day(rig, version, origin, destination)

    assert found.status == "hub_pair"
    assert {item.state for item in found.slots} == {"no_bike_option", "not_priced"}


def test_a_slot_run_again_that_succeeds_appears_priced(rig: ResultRig) -> None:
    version = a_day_with_0900_failed(rig)
    rig.rig.run_pricing_slot.execute(version, FAILED)
    assert rig.process.execute() is True

    found = day(rig, version, near("H1"), near("H3"))

    assert [item.state for item in found.slots] == ["priced"] * len(TIMES)


@pytest.mark.parametrize(
    ("origin", "destination", "status"),
    [
        (near("H1"), None, "one_point"),
        (near("H1"), at(4000, 0), "outside_zone"),
        (near("H1"), at(0, 1800), "no_hub_here"),
        (near("H1", 10), near("H1", -10), "same_hub"),
        (near("H1"), near("H2"), "under_minimum_distance"),
    ],
)
def test_points_that_are_not_a_hub_pair_name_the_case_and_list_no_slot(
    rig: ResultRig, origin: str, destination: str | None, status: str
) -> None:
    version = a_day_with_0900_failed(rig)

    found = day(rig, version, origin, destination)

    assert (found.status, found.slots) == (status, ())


def test_under_minimum_distance_carries_the_minimum_trip_distance(rig: ResultRig) -> None:
    version = a_day_with_0900_failed(rig)

    found = day(rig, version, near("H1"), near("H2"))

    assert found.min_trip_distance_m is not None
    assert (found.min_trip_distance_m.value, found.min_trip_distance_m.unit) == (600, "m")
    assert day(rig, version, near("H1"), near("H3")).min_trip_distance_m is None


def test_no_point_is_refused(rig: ResultRig) -> None:
    with pytest.raises(NoPoint):
        day(rig, rig.finished(), None, None)


def test_a_malformed_point_is_refused_before_the_version_is_read(rig: ResultRig) -> None:
    with pytest.raises(MalformedPoint):
        day(rig, "nope", "abc", None)


def test_an_unknown_pricing_version_is_refused(rig: ResultRig) -> None:
    with pytest.raises(PricingVersionNotFound):
        day(rig, "geneva-3km.v1.Z", near("H1"), near("H3"))


def test_a_version_with_no_priced_slot_has_no_result(rig: ResultRig) -> None:
    with pytest.raises(ResultNotFound):
        day(rig, rig.version(), near("H1"), near("H3"))
    version, _ = a_day_run(rig, None)
    with pytest.raises(ResultNotFound):
        day(rig, version, near("H1"), near("H3"))


class CountingSolves:
    """The rig's solves, counting the reads of a pair's rows."""

    def __init__(self, inner: Solves) -> None:
        self.inner = inner
        self.pair_reads = 0

    def __getattr__(self, name: str) -> object:
        return getattr(self.inner, name)

    def pair_rows_by_slot(
        self, pricing_version_id: str, origin_hub: str, destination_hub: str
    ) -> Mapping[str, list[SolveRow]]:
        self.pair_reads += 1
        return self.inner.pair_rows_by_slot(pricing_version_id, origin_hub, destination_hub)


class CountingTrips:
    """The rig's trip reads, counting the reads of a pair's options."""

    def __init__(self, inner: TripReads) -> None:
        self.inner = inner
        self.pair_reads = 0
        self.single_slot_reads = 0

    def __getattr__(self, name: str) -> object:
        return getattr(self.inner, name)

    def pair_options_by_slot(
        self, slot_ids: Collection[str], origin_hub: str, destination_hub: str
    ) -> Mapping[str, list[RouteOptionRow]]:
        self.pair_reads += 1
        return self.inner.pair_options_by_slot(slot_ids, origin_hub, destination_hub)

    def pair_options(
        self, slot_id: str, origin_hub: str, destination_hub: str
    ) -> list[RouteOptionRow]:
        self.single_slot_reads += 1
        return self.inner.pair_options(slot_id, origin_hub, destination_hub)


def test_the_day_row_reads_the_rows_and_the_options_once_whatever_the_slot_count(
    rig: ResultRig,
) -> None:
    version = a_day_with_0900_failed(rig)
    solves = CountingSolves(rig.rig.solves)
    trips = CountingTrips(rig.trips)
    use_case = QuoteTripDay(rig.lookup, rig.rig.pricing, solves, trips)  # type: ignore[arg-type]

    found = use_case.execute(version, near("H1"), near("H3"))

    assert len(found.slots) == 13
    assert (solves.pair_reads, trips.pair_reads, trips.single_slot_reads) == (1, 1, 0)
