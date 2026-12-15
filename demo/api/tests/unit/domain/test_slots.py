from datetime import date, time

import pytest

from pricing_demo.domain.city_datasets import RoutingMoment
from pricing_demo.domain.pricing_versions import DraftDay, DraftSlot, ResultNotFound
from pricing_demo.domain.slots import (
    ResolvedSlot,
    SlotUnknown,
    hhmm,
    is_one_period_shape,
    one_slot_day,
    resolve_slot,
    slot_id,
    slot_time,
)

INSTANCE = "geneva-3km.v1"
VERSION = "geneva-3km.v1.A"
MOMENT = RoutingMoment(date(2025, 3, 10), time(8, 30), arrive_by=True, provisional=False)


def resolve(
    key: str | None,
    times: tuple[str, ...] = ("0830",),
    priced: tuple[str, ...] = ("0830",),
    origin: str = "one_period",
) -> ResolvedSlot:
    return resolve_slot(key, times, priced, origin, INSTANCE, VERSION)  # type: ignore[arg-type]


def test_an_hhmm_naming_a_slot_selects_it() -> None:
    assert resolve("0830") == ResolvedSlot("0830")


def test_a_legacy_period_id_resolves_to_the_slot_of_a_one_period_version() -> None:
    assert resolve(f"{INSTANCE}.mon-08") == ResolvedSlot("0830", resolved_from_legacy=True)


def test_the_legacy_key_resolves_to_the_slot_of_a_one_period_version() -> None:
    assert resolve("mon-08") == ResolvedSlot("0830", resolved_from_legacy=True)


def test_the_legacy_key_on_a_day_version_is_slot_unknown() -> None:
    with pytest.raises(SlotUnknown):
        resolve("mon-08", origin="day")


def test_a_key_that_names_no_slot_is_slot_unknown() -> None:
    for key in ("0900", "tue-17", f"{INSTANCE}.sun-03", "other", ""):
        with pytest.raises(SlotUnknown):
            resolve(key)


def test_absent_selects_the_first_slot_with_a_result() -> None:
    assert resolve(None, ("0700", "0800", "0900"), ("0900", "0800"), "day") == ResolvedSlot(
        "0800", defaulted=True
    )


def test_a_slot_without_a_result_selects_the_first_slot_with_one() -> None:
    assert resolve("0700", ("0700", "0800"), ("0800",), "day") == ResolvedSlot(
        "0800", not_priced="0700"
    )


def test_no_slot_with_a_result_is_no_result() -> None:
    with pytest.raises(ResultNotFound):
        resolve(None, priced=())
    with pytest.raises(ResultNotFound):
        resolve("0830", priced=())


def test_slot_ids_and_times() -> None:
    assert slot_id(VERSION, "0830") == "geneva-3km.v1.A.0830"
    assert slot_time("geneva-3km.v1.A.0830") == "0830"
    assert hhmm(time(8, 30)) == "0830"


def test_the_one_slot_day_of_a_routing_moment() -> None:
    assert one_slot_day(MOMENT) == DraftDay(
        date(2025, 3, 10), "0830", "0830", 60, (DraftSlot("0830", 100, True),)
    )


def test_a_one_slot_day_at_the_routing_moment_has_the_one_period_shape() -> None:
    assert is_one_period_shape(date(2025, 3, 10), ("0830",), MOMENT)
    assert not is_one_period_shape(date(2025, 3, 11), ("0830",), MOMENT)
    assert not is_one_period_shape(None, ("0830",), MOMENT)
    assert not is_one_period_shape(date(2025, 3, 10), ("0800",), MOMENT)
    assert not is_one_period_shape(date(2025, 3, 10), ("0830", "0930"), MOMENT)
