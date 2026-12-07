from collections.abc import Mapping, Sequence
from dataclasses import dataclass, replace
from datetime import date

from pricing_demo.application.ports.city_instances import CityInstances
from pricing_demo.application.ports.pricing_versions import PricingVersions
from pricing_demo.application.ports.solves import Solves
from pricing_demo.application.result_lookup import ResultLookup
from pricing_demo.application.use_cases.get_day import GetDay
from pricing_demo.application.use_cases.get_pricing_result import GetPricingResult, PricingResult
from pricing_demo.domain.comparison import (
    ComparedVersion,
    ComparisonGroup,
    DayLinePoint,
    DifferentInstances,
    FlatReference,
    HubDifference,
    NearestSlots,
    PairDifference,
    SlotStateAt,
    check_version_count,
    comparison_groups,
    derived_hub_differences,
    derived_pair_differences,
    flat_references,
    goal_numbers,
    identical_solve_groups,
    is_well_formed_time,
    nearest_slots,
    slot_state_at,
    version_day_line,
)
from pricing_demo.domain.numbers import Number
from pricing_demo.domain.pricing_versions import (
    NoResult,
    PricingVersion,
    PricingVersionNotFound,
    ResultNotFound,
)
from pricing_demo.domain.slots import ResolvedSlot, SlotUnknown, parse_slot
from pricing_demo.domain.solves import PT_BIKE


@dataclass(frozen=True)
class ComparedVersionView:
    """A compared version with its result (simulations, model split, package) and the reference
    of its flat simulation."""

    version: PricingVersion
    result: PricingResult
    flat_reference: str
    package_fingerprint: str
    package_commit: str | None
    goals: dict[str, Number]


@dataclass(frozen=True)
class VersionAtSlot:
    """A compared version at the compared time: whether the time is a slot of its day, whether
    that slot is priced, its priced slots nearest to the time, its day line, and its view when
    it is priced there (None otherwise)."""

    version: PricingVersion
    date: date | None
    slot_present: bool
    # None when the time is not a slot of the version's day.
    slot_state: SlotStateAt | None
    # The slot's demand level in percent; None when the time is not a slot of its day.
    slot_level: int | None
    nearest_slots: NearestSlots
    day_line: tuple[DayLinePoint, ...]
    view: ComparedVersionView | None


@dataclass(frozen=True)
class Comparison:
    instance_version_id: str
    instance_version_name: str
    # The slot compared (`HHMM`), how the request selected it, and the first version's date.
    slot: ResolvedSlot
    date: date | None
    # The versions priced at the slot, in letter order: the table's.
    versions: tuple[ComparedVersionView, ...]
    flat_references: tuple[FlatReference, ...]
    groups: tuple[ComparisonGroup, ...]
    # The last two versions priced at the slot; None when fewer than two are.
    pair_difference_letters: tuple[str, str] | None
    pair_differences: tuple[PairDifference, ...]
    hub_differences: tuple[HubDifference, ...]
    identical_solves: tuple[tuple[str, ...], ...]
    # Every compared version at the slot, in letter order.
    at_slot: tuple[VersionAtSlot, ...]


def _letter_order(version: PricingVersion) -> tuple[int, str]:
    return len(version.letter), version.letter


class ComparePricingVersions:
    """Two to four finished versions of one instance version side by side, at one time of day.
    Computed on each request from the stored results, never stored. Checks, in order: the
    count, that each version exists, that they share an instance version, that each has a
    priced slot (`NoResult`), and that the time asked is an `HHMM` or a legacy key of a
    migrated version (`SlotUnknown`). Every version answers at that one time, from its day
    (`GetDay`, the one reading of a version's slots): a version that lacks the time, or does
    not price it, has no column in the table and is never refused for it. With no time asked,
    the earliest priced slot time among the versions is compared."""

    def __init__(
        self,
        pricing: PricingVersions,
        get_result: GetPricingResult,
        solves: Solves,
        instances: CityInstances,
        lookup: ResultLookup,
        get_day: GetDay,
    ) -> None:
        self._pricing = pricing
        self._get_result = get_result
        self._solves = solves
        self._instances = instances
        self._lookup = lookup
        self._get_day = get_day

    def execute(self, version_ids: Sequence[str], slot: str | None = None) -> Comparison:
        check_version_count(len(version_ids))
        distinct = list(dict.fromkeys(version_ids))
        found = []
        for version_id in distinct:
            version = self._pricing.get(version_id)
            if version is None:
                raise PricingVersionNotFound(version_id)
            found.append(version)
        check_version_count(len(distinct))
        instance_version_ids = sorted({item.instance_version_id for item in found})
        if len(instance_version_ids) > 1:
            raise DifferentInstances(instance_version_ids)
        ordered = sorted(found, key=_letter_order)
        priced_times = {}
        for version in ordered:
            times = self._lookup.priced_times(version.id)
            if not times:
                raise NoResult(version.id)
            priced_times[version.id] = times
        asked = self._asked(ordered, slot, priced_times)
        readings = [self._reading(version, asked.time) for version in ordered]
        results = []
        for version, reading in zip(ordered, readings, strict=True):
            if reading.slot_state != "priced":
                continue
            try:
                found_result = self._lookup.find_exact(version.id, asked.time)
            except ResultNotFound as error:
                raise NoResult(version.id) from error
            results.append(self._get_result.of(found_result))
        compared = [self._compared(item) for item in results]
        references = flat_references(compared)
        by_letter = {item.letter: item.flat_reference_id for item in compared}
        views = tuple(
            ComparedVersionView(
                item.version,
                item,
                by_letter[item.version.letter],
                item.provenance.package_fingerprint,
                item.provenance.package_commit,
                goal_numbers(item.version.goals),
            )
            for item in results
        )
        view_of = {item.version.id: item for item in views}
        at_slot = tuple(replace(item, view=view_of.get(item.version.id)) for item in readings)
        return self._assemble(
            instance_version_ids[0], asked, ordered, compared, references, views, at_slot
        )

    def _asked(
        self,
        versions: list[PricingVersion],
        key: str | None,
        priced_times: Mapping[str, Sequence[str]],
    ) -> ResolvedSlot:
        """The one time every version is read at: the `HHMM` asked; a legacy key, resolved by
        the slot parser of a migrated version (`SlotUnknown` without one); or, when none is
        asked, the earliest priced slot time among the versions."""
        if key is None:
            earliest = min(time for times in priced_times.values() for time in times)
            return ResolvedSlot(earliest, defaulted=True)
        if is_well_formed_time(key):
            return ResolvedSlot(key)
        migrated = next((item for item in versions if item.origin == "one_period"), None)
        if migrated is None:
            raise SlotUnknown(versions[0].id, key)
        times = [item.time for item in self._pricing.slots_of(migrated.id)]
        time, legacy = parse_slot(
            key, times, migrated.origin, migrated.instance_version_id, migrated.id
        )
        return ResolvedSlot(time, resolved_from_legacy=legacy)

    def _reading(self, version: PricingVersion, time: str) -> VersionAtSlot:
        """The version at `time`, read from its day."""
        day = self._get_day.execute(version.id)
        at = next((item for item in day.slots if item.slot.time == time), None)
        priced = [item.slot.time for item in day.slots if slot_state_at(item.state) == "priced"]
        return VersionAtSlot(
            version,
            None if version.day is None else version.day.date,
            at is not None,
            None if at is None else slot_state_at(at.state),
            None if at is None else at.slot.level,
            nearest_slots(priced, time),
            version_day_line((item.slot, item.state, item.summary) for item in day.slots),
            None,
        )

    def _assemble(
        self,
        instance_version_id: str,
        slot: ResolvedSlot,
        versions: list[PricingVersion],
        compared: list[ComparedVersion],
        references: tuple[FlatReference, ...],
        views: tuple[ComparedVersionView, ...],
        at_slot: tuple[VersionAtSlot, ...],
    ) -> Comparison:
        # The differences of the last two versions priced at the slot, none with fewer.
        pair = compared[-2:] if len(compared) >= 2 else None
        instance_version = self._instances.get_version(instance_version_id)
        instance = (
            None
            if instance_version is None
            else self._instances.get_instance(instance_version.instance_id)
        )
        name = (
            instance_version_id
            if instance is None or instance_version is None
            else f"{instance.name} v{instance_version.number}"
        )
        first = versions[0].day
        return Comparison(
            instance_version_id,
            name,
            slot,
            None if first is None else first.date,
            views,
            references,
            # No table when no version is priced at the slot.
            comparison_groups(compared, references) if compared else (),
            None if pair is None else (pair[0].letter, pair[1].letter),
            () if pair is None else derived_pair_differences(pair[0], pair[1]),
            () if pair is None else derived_hub_differences(pair[0], pair[1]),
            identical_solve_groups(compared),
            at_slot,
        )

    def _compared(self, result: PricingResult) -> ComparedVersion:
        by_scheme = {item.link.price_scheme: item for item in result.simulations}
        flat = by_scheme["flat"]
        solve_key = result.provenance.solve_key
        offered = sum(
            1
            for row in self._solves.rows(solve_key)
            if row.type == PT_BIKE and row.bike_price is not None
        )
        return ComparedVersion(
            result.version.letter,
            result.version.goals,
            result.numbers,
            by_scheme["model_prices"].summary,
            flat.summary,
            flat.rule_current,
            solve_key,
            result.advanced,
            offered,
        )
