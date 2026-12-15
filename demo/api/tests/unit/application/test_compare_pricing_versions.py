from dataclasses import replace
from datetime import date
from pathlib import Path

import pytest

from pricing_demo.application.use_cases.compare_pricing_versions import Comparison, VersionAtSlot
from pricing_demo.domain.comparison import DifferentInstances, VersionCountOutOfRange
from pricing_demo.domain.pricing_versions import (
    DraftDay,
    DraftSlot,
    NoResult,
    PricingVersionNotFound,
    new_draft_goals,
)
from pricing_demo.domain.slots import ResolvedSlot, SlotUnknown
from pricing_demo.domain.traveller_simulation import BalancedScore
from tests.support.day_slots import (
    FAILED,
    TIMES,
    a_day_with_0900_failed,
    a_day_with_no_priced_slot,
    simulate_under_a_later_rule,
)
from tests.support.pricing_runs import INSTANCE_VERSION
from tests.support.results import LEGACY_PERIOD, SLOT, ResultRig
from tests.support.runs import T0


@pytest.fixture
def rig(tmp_path: Path) -> ResultRig:
    return ResultRig(tmp_path)


def test_two_finished_versions_are_compared_with_the_top_level_facts(rig: ResultRig) -> None:
    a, b = rig.finished(), rig.finished(cost_bike_chf=0.7)

    comparison = rig.compare.execute([a, b], None)

    assert comparison.instance_version_id == "geneva-3km.v1"
    assert comparison.instance_version_name == "Geneva 3 km v1"
    assert comparison.slot == ResolvedSlot(SLOT, defaulted=True)
    assert comparison.date == date(2025, 3, 10)
    assert [item.version.letter for item in comparison.versions] == ["A", "B"]
    assert [item.version.id for item in comparison.versions] == [a, b]
    assert comparison.pair_difference_letters == ("A", "B")
    assert [item.name for item in comparison.groups] == [
        "simulated",
        "model",
        "derived",
        "goals_that_differ",
        "solver",
    ]
    assert [item.result.simulations[0].link.price_scheme for item in comparison.versions] == [
        "model_prices",
        "model_prices",
    ]
    assert all(item.package_fingerprint for item in comparison.versions)
    goals = {row.key for row in comparison.groups[3].rows}
    assert goals == {"cost_bike_chf"}


def test_four_versions_come_in_letter_order_whatever_the_given_order(rig: ResultRig) -> None:
    ids = [rig.finished(cost_bike_chf=0.5 + 0.1 * index) for index in range(4)]

    comparison = rig.compare.execute([ids[2], ids[0], ids[3], ids[1]], SLOT)

    assert [item.version.letter for item in comparison.versions] == ["A", "B", "C", "D"]
    assert comparison.pair_difference_letters == ("C", "D")
    row = comparison.groups[0].rows[0]
    assert set(row.values) == {"A", "B", "C", "D"}


def test_versions_differing_only_by_the_flat_price_share_their_solve(rig: ResultRig) -> None:
    a = rig.finished()
    b = rig.finished(flat_price_per_ride_chf=2.5)

    comparison = rig.compare.execute([a, b], None)

    assert comparison.identical_solves == (("A", "B"),)
    assert [row.key for row in comparison.groups[3].rows] == ["flat_price_per_ride_chf"]
    assert comparison.pair_differences == ()
    assert len(comparison.flat_references) == 2


def test_versions_with_the_same_flat_price_share_one_reference_and_no_solve(
    rig: ResultRig,
) -> None:
    a, b = rig.finished(), rig.finished(ridership_weight=9.0)

    comparison = rig.compare.execute([a, b], None)

    assert len(comparison.flat_references) == 1
    assert comparison.flat_references[0].letters == ("A", "B")
    assert {item.flat_reference for item in comparison.versions} == {
        comparison.flat_references[0].id
    }
    assert comparison.identical_solves == ()


def test_a_different_cost_of_one_ride_gives_its_own_reference_on_the_same_simulation(
    rig: ResultRig,
) -> None:
    a, b = rig.finished(), rig.finished(cost_bike_chf=0.9)

    comparison = rig.compare.execute([a, b], None)

    references = comparison.flat_references
    assert [item.letters for item in references] == [("A",), ("B",)]
    assert references[0].simulation_key == references[1].simulation_key
    assert references[0].id != references[1].id
    assert [item.flat_reference for item in comparison.versions] == [item.id for item in references]
    assert [item.cost_bike_chf.value for item in references] == [0.6, 0.9]
    profit = next(row for row in comparison.groups[0].rows if row.key == "profit")
    flat_b = profit.flats[references[1].id]
    assert flat_b is not None
    assert profit.values["B"] is not None
    assert profit.changes["B"] is not None
    assert profit.changes["B"].value == pytest.approx(profit.values["B"].value - flat_b.value)


def test_a_version_simulated_under_an_older_rule_has_its_own_flat_reference(
    rig: ResultRig,
) -> None:
    a = rig.finished()
    newer = BalancedScore(0.6, 0.4, rule_version=2)
    rig.use_rule(newer)
    rig.current_rule(newer)
    b = rig.finished()

    comparison = rig.compare.execute([a, b], None)

    assert [item.letters for item in comparison.flat_references] == [("A",), ("B",)]
    assert [item.rule_current for item in comparison.flat_references] == [False, True]
    assert [
        [sim.rule_current for sim in item.result.simulations] for item in comparison.versions
    ] == [[False, False], [True, True]]


def test_the_count_is_checked_first(rig: ResultRig) -> None:
    a = rig.finished()
    with pytest.raises(VersionCountOutOfRange):
        rig.compare.execute([a], None)
    with pytest.raises(VersionCountOutOfRange):
        rig.compare.execute([a, a], None)
    ids = [rig.finished() for _ in range(4)]
    with pytest.raises(VersionCountOutOfRange):
        rig.compare.execute([*ids, a], None)
    with pytest.raises(VersionCountOutOfRange):
        rig.compare.execute(["nope"], None)


def test_an_unknown_version_is_not_found(rig: ResultRig) -> None:
    a = rig.finished()
    with pytest.raises(PricingVersionNotFound):
        rig.compare.execute([a, "geneva-3km.v1.Z"], None)


def test_versions_of_two_instance_versions_are_refused_before_their_results_are_read(
    rig: ResultRig,
) -> None:
    a = rig.finished()
    draft = rig.version()
    stored = rig.rig.pricing.get(draft)
    assert stored is not None
    rig.rig.pricing._versions[draft] = replace(stored, instance_version_id="geneva-3km.v2")

    with pytest.raises(DifferentInstances):
        rig.compare.execute([a, draft], None)


def test_a_version_without_a_result_is_refused_as_no_result(rig: ResultRig) -> None:
    a = rig.finished()
    draft = rig.version()

    with pytest.raises(NoResult) as raised:
        rig.compare.execute([a, draft], None)

    assert raised.value.version_id == draft


def finished_on(rig: ResultRig, day_date: date, **changes: float) -> str:
    """A finished version of the rig's one slot, 08:30, on `day_date`."""
    goals = new_draft_goals(None).replacing(changes)
    day = DraftDay(day_date, SLOT, SLOT, 60, (DraftSlot(SLOT, 100, True),))
    version = rig.rig.pricing.create_draft(INSTANCE_VERSION, None, goals, day, None, T0).id
    rig.run(version)
    return version


def at(comparison: Comparison, letter: str) -> VersionAtSlot:
    return next(item for item in comparison.at_slot if item.version.letter == letter)


def test_a_named_slot_selects_it_in_every_version(rig: ResultRig) -> None:
    a, b = rig.finished(), rig.finished(cost_bike_chf=0.7)

    comparison = rig.compare.execute([a, b], SLOT)

    assert comparison.slot == ResolvedSlot(SLOT)
    assert [item.version.id for item in comparison.at_slot] == [a, b]
    for item in comparison.at_slot:
        assert (item.slot_present, item.slot_state, item.slot_level) == (True, "priced", 100)
        assert (item.nearest_slots.before, item.nearest_slots.after) == (None, None)
        assert item.view is not None
        assert item.date == date(2025, 3, 10)
    assert [item.view for item in comparison.at_slot] == list(comparison.versions)


def test_the_legacy_period_resolves_in_each_one_period_version(rig: ResultRig) -> None:
    a, b = rig.finished(), rig.finished(cost_bike_chf=0.7)
    for version in (a, b):
        rig.rig.pricing.set_origin(version, "one_period")

    comparison = rig.compare.execute([a, b], LEGACY_PERIOD)

    assert comparison.slot == ResolvedSlot(SLOT, resolved_from_legacy=True)


def test_a_slot_one_version_lacks_answers_its_nearest_slots_and_no_column(
    rig: ResultRig,
) -> None:
    a, b = rig.finished(), a_day_with_0900_failed(rig)

    comparison = rig.compare.execute([a, b], SLOT)

    assert comparison.slot == ResolvedSlot(SLOT)
    absent = at(comparison, "B")
    assert (absent.slot_present, absent.slot_state, absent.slot_level) == (False, None, None)
    # 09:00 failed: the nearest priced slots skip it.
    assert (absent.nearest_slots.before, absent.nearest_slots.after) == ("0800", "1000")
    assert absent.view is None
    assert [item.version.letter for item in comparison.versions] == ["A"]
    assert at(comparison, "A").slot_state == "priced"


def test_differences_need_two_versions_priced_at_the_slot(rig: ResultRig) -> None:
    a, b = rig.finished(), a_day_with_0900_failed(rig)

    comparison = rig.compare.execute([a, b], SLOT)

    assert comparison.pair_difference_letters is None
    assert comparison.pair_differences == ()
    assert comparison.hub_differences == ()
    simulated = comparison.groups[0]
    assert set(simulated.rows[0].values) == {"A"}


def test_a_slot_not_priced_in_one_version_reads_not_priced_and_is_never_no_result(
    rig: ResultRig,
) -> None:
    a, b = rig.finished(), a_day_with_0900_failed(rig)
    c = rig.finished(cost_bike_chf=0.7)

    comparison = rig.compare.execute([a, b, c], "0800")

    failed = rig.compare.execute([a, b, c], FAILED)
    item = at(failed, "B")
    assert (item.slot_present, item.slot_state, item.slot_level) == (True, "not_priced", 100)
    assert (item.nearest_slots.before, item.nearest_slots.after) == ("0800", "1000")
    assert item.view is None
    # B priced at 08:00, A and C have no slot there.
    assert [entry.slot_present for entry in comparison.at_slot] == [False, True, False]
    assert [entry.version.letter for entry in comparison.versions] == ["B"]


def test_the_last_two_versions_priced_at_the_slot_give_the_differences(rig: ResultRig) -> None:
    a = rig.finished()
    b = rig.finished(cost_bike_chf=0.7)
    c = a_day_with_0900_failed(rig)

    comparison = rig.compare.execute([a, b, c], SLOT)

    assert [item.version.letter for item in comparison.versions] == ["A", "B"]
    assert comparison.pair_difference_letters == ("A", "B")
    assert comparison.hub_differences


def test_a_time_no_version_prices_answers_every_version_and_an_empty_table(
    rig: ResultRig,
) -> None:
    a, b = rig.finished(), a_day_with_0900_failed(rig)

    comparison = rig.compare.execute([a, b], FAILED)

    assert comparison.slot == ResolvedSlot(FAILED)
    assert [(item.slot_present, item.slot_state) for item in comparison.at_slot] == [
        (False, None),
        (True, "not_priced"),
    ]
    assert (at(comparison, "A").nearest_slots.before, at(comparison, "A").nearest_slots.after) == (
        SLOT,
        None,
    )
    assert comparison.versions == ()
    assert comparison.groups == ()
    assert comparison.flat_references == ()
    assert comparison.pair_difference_letters is None
    assert comparison.pair_differences == ()
    assert comparison.identical_solves == ()


def test_a_well_formed_time_that_is_no_slot_of_any_version_is_answered(rig: ResultRig) -> None:
    a, b = rig.finished(), rig.finished(cost_bike_chf=0.7)

    comparison = rig.compare.execute([a, b], "0735")

    assert comparison.slot == ResolvedSlot("0735")
    assert [item.slot_present for item in comparison.at_slot] == [False, False]
    assert [
        (item.nearest_slots.before, item.nearest_slots.after) for item in comparison.at_slot
    ] == [
        (None, SLOT),
        (None, SLOT),
    ]


def test_versions_of_different_dates_compare_and_the_first_date_is_the_comparisons(
    rig: ResultRig,
) -> None:
    a = finished_on(rig, date(2025, 3, 11))
    b = finished_on(rig, date(2025, 3, 15), cost_bike_chf=0.7)

    comparison = rig.compare.execute([a, b], SLOT)

    assert [item.date for item in comparison.at_slot] == [date(2025, 3, 11), date(2025, 3, 15)]
    assert comparison.date == date(2025, 3, 11)
    assert comparison.pair_difference_letters == ("A", "B")


def test_the_day_line_reads_each_slot_of_the_versions_day(rig: ResultRig) -> None:
    a, b = rig.finished(), a_day_with_0900_failed(rig)
    rig.current_rule(BalancedScore())

    comparison = rig.compare.execute([a, b], SLOT)

    line = at(comparison, "B").day_line
    assert [item.slot for item in line] == list(TIMES)
    assert [item.is_last for item in line] == [time == TIMES[-1] for time in TIMES]
    states = {item.slot: item.state for item in line}
    assert states[FAILED] == "not_priced"
    assert {state for time, state in states.items() if time != FAILED} == {"priced"}
    priced = next(item for item in line if item.slot == "0800")
    assert priced.mean_bike_price is not None
    assert priced.mean_bike_price.unit == "chf_per_bike_leg"
    assert priced.mean_bike_price.source == "derived"
    assert next(item for item in line if item.slot == FAILED).mean_bike_price is None


def test_a_slot_priced_but_not_summarised_is_priced_with_a_not_summarised_point(
    rig: ResultRig,
) -> None:
    a, b = rig.finished(), a_day_with_0900_failed(rig)
    rig.current_rule(BalancedScore())
    simulate_under_a_later_rule(rig, b, "0800")
    rig.current_rule(BalancedScore(0.6, 0.4, rule_version=2))

    comparison = rig.compare.execute([a, b], "0800")

    item = at(comparison, "B")
    assert item.slot_state == "priced"
    point = next(entry for entry in item.day_line if entry.slot == "0800")
    assert (point.state, point.mean_bike_price) == ("not_summarised", None)
    assert [entry.version.letter for entry in comparison.versions] == ["B"]


def test_without_a_slot_the_earliest_priced_time_among_the_versions_is_compared(
    rig: ResultRig,
) -> None:
    a, b = rig.finished(), a_day_with_0900_failed(rig)

    comparison = rig.compare.execute([a, b], None)

    assert comparison.slot == ResolvedSlot(TIMES[0], defaulted=True)
    assert [item.slot_present for item in comparison.at_slot] == [False, True]


def test_a_legacy_key_reads_the_migrated_versions_slot_in_every_version(rig: ResultRig) -> None:
    a, b = rig.finished(), a_day_with_0900_failed(rig)
    rig.rig.pricing.set_origin(a, "one_period")

    comparison = rig.compare.execute([a, b], LEGACY_PERIOD)

    assert comparison.slot == ResolvedSlot(SLOT, resolved_from_legacy=True)
    assert [item.slot_present for item in comparison.at_slot] == [True, False]


def test_a_legacy_key_without_a_migrated_version_is_slot_unknown(rig: ResultRig) -> None:
    a, b = rig.finished(), a_day_with_0900_failed(rig)

    for key in (LEGACY_PERIOD, "mon-08"):
        with pytest.raises(SlotUnknown):
            rig.compare.execute([a, b], key)


def test_a_value_neither_hhmm_nor_a_legacy_key_is_slot_unknown(rig: ResultRig) -> None:
    a, b = rig.finished(), rig.finished(cost_bike_chf=0.7)
    rig.rig.pricing.set_origin(a, "one_period")

    for key in ("sun-03", f"{a}.sun-03", "2400", "8:30"):
        with pytest.raises(SlotUnknown):
            rig.compare.execute([a, b], key)


def test_a_sealed_version_with_no_priced_slot_is_no_result(rig: ResultRig) -> None:
    a, b = rig.finished(), a_day_with_no_priced_slot(rig)

    for key in (None, SLOT):
        with pytest.raises(NoResult) as raised:
            rig.compare.execute([a, b], key)
        assert raised.value.version_id == b
