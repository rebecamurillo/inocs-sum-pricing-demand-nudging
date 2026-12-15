"""Slots: the times of a pricing version's day, and the one parser of the slot a request names
(ARCHITECTURE.md § 3.3, § 5).

A slot's id is `{pricing version}.{HHMM}`; the API names it by its `HHMM` only. Pure: no I/O.
"""

from collections.abc import Collection, Sequence
from dataclasses import dataclass
from datetime import date, time

from pricing_demo.domain.city_datasets import RoutingMoment
from pricing_demo.domain.city_instances import FIRST_PERIOD_KEY
from pricing_demo.domain.errors import DomainError
from pricing_demo.domain.pricing_versions import (
    DEFAULT_EVERY_MIN as DEFAULT_EVERY_MIN,
)
from pricing_demo.domain.pricing_versions import (
    DEFAULT_LEVEL as DEFAULT_LEVEL,
)
from pricing_demo.domain.pricing_versions import (
    DraftDay,
    DraftSlot,
    NotOnePeriodShape,
    Origin,
    PricingVersion,
    ResultNotFound,
)


class SlotUnknown(DomainError):
    """A request named a slot the pricing version does not have."""

    def __init__(self, version_id: str, key: str) -> None:
        self.version_id = version_id
        self.key = key
        super().__init__(f"The pricing version {version_id} has no slot {key!r}.")


@dataclass(frozen=True)
class ResolvedSlot:
    """The slot a request selects, with how it was selected: `defaulted` when none was named,
    `not_priced` the asked `HHMM` when that slot has no result and another was selected,
    `resolved_from_legacy` when the key was a period of before days."""

    time: str
    defaulted: bool = False
    not_priced: str | None = None
    resolved_from_legacy: bool = False


def hhmm(value: time) -> str:
    return value.strftime("%H%M")


def slot_id(pricing_version_id: str, slot_time_hhmm: str) -> str:
    return f"{pricing_version_id}.{slot_time_hhmm}"


def slot_time(slot: str) -> str:
    """`geneva-3km.v1.A.0830` -> `0830`."""
    return slot.rsplit(".", 1)[-1]


def legacy_period_id(instance_version_id: str) -> str:
    """The id the one period of an instance version had before days."""
    return f"{instance_version_id}.{FIRST_PERIOD_KEY}"


def parse_slot(
    key: str,
    times: Sequence[str],
    origin: Origin,
    instance_version_id: str,
    version_id: str,
) -> tuple[str, bool]:
    """The `HHMM` of the slot `key` names, and whether it was a legacy key. An `HHMM` names a
    slot of the version; on a version of origin `one_period`, the legacy period id
    `{instance version}.mon-08` and the key `mon-08` name its one slot. Anything else raises
    `SlotUnknown`."""
    if key in times:
        return key, False
    if (
        origin == "one_period"
        and len(times) == 1
        and key in (FIRST_PERIOD_KEY, legacy_period_id(instance_version_id))
    ):
        return times[0], True
    raise SlotUnknown(version_id, key)


def resolve_slot(
    key: str | None,
    times: Sequence[str],
    priced: Collection[str],
    origin: Origin,
    instance_version_id: str,
    version_id: str,
) -> ResolvedSlot:
    """The one slot parser of the read routes. Absent selects the first slot with a result; a
    named slot without a result selects the first slot with one; `ResultNotFound` when no slot
    has a result, `SlotUnknown` when the key names no slot."""
    first = min((item for item in times if item in priced), default=None)
    if key is None:
        if first is None:
            raise ResultNotFound(version_id)
        return ResolvedSlot(first, defaulted=True)
    named, legacy = parse_slot(key, times, origin, instance_version_id, version_id)
    if named in priced:
        return ResolvedSlot(named, resolved_from_legacy=legacy)
    if first is None:
        raise ResultNotFound(version_id)
    return ResolvedSlot(first, not_priced=named, resolved_from_legacy=legacy)


def one_slot_day(moment: RoutingMoment) -> DraftDay:
    """The day of one slot at a data set's routing moment: what a period was."""
    at = hhmm(moment.time)
    return DraftDay(moment.date, at, at, DEFAULT_EVERY_MIN, (DraftSlot(at, DEFAULT_LEVEL, True),))


def is_one_period_shape(day_date: date | None, times: Sequence[str], moment: RoutingMoment) -> bool:
    """Whether a day is one slot at the routing moment of its data set."""
    return day_date == moment.date and list(times) == [hhmm(moment.time)]


def ensure_one_period_shape(
    version: PricingVersion, times: Sequence[str], moment: RoutingMoment
) -> None:
    """Refuse (`NotOnePeriodShape`) a version that is not sealed or whose day is not one slot
    at the routing moment of its data set: only such a version can take the origin
    `one_period`."""
    day_date = None if version.day is None else version.day.date
    if version.status != "sealed" or not is_one_period_shape(day_date, times, moment):
        raise NotOnePeriodShape(version.id)
