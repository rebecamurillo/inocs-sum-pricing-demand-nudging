from dataclasses import replace
from datetime import date, timedelta
from pathlib import Path

import pytest

from pricing_demo.domain.day_runs import SOLVER_NO_SOLUTION
from pricing_demo.domain.derived_result import DERIVATION_VERSION
from pricing_demo.domain.pricing_versions import (
    PricingVersionNotFound,
    ResultNotFound,
    new_draft_goals,
)
from pricing_demo.domain.runs import RunState
from pricing_demo.domain.slots import ResolvedSlot, SlotUnknown
from pricing_demo.domain.traveller_simulation import BalancedScore
from pricing_demo.infrastructure.fakes.package_fingerprints import FAKE_FINGERPRINT
from tests.support.day_slots import (
    FAILED,
    a_day_with_0900_failed,
    a_day_with_no_priced_slot,
    rerun_failing,
    simulate_under_a_later_rule,
    slots_priced,
)
from tests.support.day_slots import TIMES as DAY_TIMES
from tests.support.pricing_versions import ONE_SLOT_DAY, sealed_pricing_version
from tests.support.results import LEGACY_PERIOD, SLOT, ResultRig, slot_id_of
from tests.support.runs import T0
from tests.support.simulations import simulate_under


@pytest.fixture
def rig(tmp_path: Path) -> ResultRig:
    return ResultRig(tmp_path)


def test_a_finished_version_has_a_result_with_every_number_sourced(rig: ResultRig) -> None:
    version = rig.finished()

    result = rig.result.execute(version)

    assert result.slot == ResolvedSlot(SLOT, defaulted=True)
    assert result.date == date(2025, 3, 10)
    assert result.headline["ridership"].source == "model"
    assert result.headline["mean_bike_price"].source == "derived"
    assert result.headline["stations_empty_start"].source == "input"
    assert {item.group for item in result.headline.values()} == {"headline"}
    assert set(result.model_split) == {
        "travellers_pt_bike",
        "travellers_pt_only",
        "travellers_car",
        "modal_split_pt_bike",
        "modal_split_pt_only",
        "modal_split_car",
    }
    assert {item.source for item in result.model_split.values()} == {"model"}
    assert sum(
        result.model_split[f"modal_split_{mode}"].value for mode in ("pt_bike", "pt_only", "car")
    ) == pytest.approx(1.0)


def test_each_goal_has_the_models_value_and_both_simulated_values_and_their_change(
    rig: ResultRig,
) -> None:
    version = rig.finished()

    result = rig.result.execute(version)

    assert [item.name for item in result.goals] == [
        "ridership",
        "revenue",
        "cost",
        "profit",
        "mean_bike_price",
        "stations_empty",
        "stations_full",
    ]
    # The placeholder rule sends every traveller of the fake city to public transport alone:
    # no bike ride, so no mean price per ride (absent, never 0).
    for goal in result.goals:
        assert goal.model is not None
        if goal.name == "mean_bike_price":
            assert (goal.model_prices, goal.flat, goal.change) == (None, None, None)
            continue
        assert goal.model_prices is not None
        assert goal.flat is not None
        assert goal.model_prices.source == goal.flat.source == "simulation"
        assert goal.change is not None
        assert goal.change.value == pytest.approx(goal.model_prices.value - goal.flat.value)
    ridership = result.goals[0]
    assert ridership.model is not None
    assert ridership.model.source == "model"
    revenue = next(item for item in result.goals if item.name == "revenue")
    assert revenue.model is not None
    assert revenue.model.source == "derived"


def test_the_simulated_goals_come_from_the_stored_simulations(rig: ResultRig) -> None:
    version = rig.finished()
    result = rig.result.execute(version)

    for simulation in result.simulations:
        stored = rig.rig.simulations.summary_of(simulation.link.simulation_key)
        assert stored is not None
        assert simulation.goals["ridership"].value == stored.travellers_per_mode.get("pt_bike", 0)
        assert simulation.goals["revenue"].value == stored.bike_revenue_chf
        assert simulation.goals["cost"].value == pytest.approx(0.6 * stored.bike_rides)
    assert [item.link.price_scheme for item in result.simulations] == ["model_prices", "flat"]


def test_a_simulation_says_whether_its_rule_is_the_current_one(rig: ResultRig) -> None:
    version = rig.finished()

    assert [item.rule_current for item in rig.result.execute(version).simulations] == [False, False]

    rig.current_rule(BalancedScore())
    assert [item.rule_current for item in rig.result.execute(version).simulations] == [True, True]

    rig.current_rule(BalancedScore(0.6, 0.4, rule_version=2))
    assert [item.rule_current for item in rig.result.execute(version).simulations] == [
        False,
        False,
    ]


def test_the_latest_simulation_of_each_scheme_is_shown_and_all_of_them_are_listed(
    rig: ResultRig,
) -> None:
    version = rig.finished()
    newer = BalancedScore(0.6, 0.4, rule_version=2)
    # Later than the run's own: its heartbeat may have moved the clock past T0.
    later = rig.rig.clock.now() + timedelta(seconds=1)
    simulate_under(rig.rig.simulations, version, slot_id_of(version), newer, created_at=later)
    rig.current_rule(newer)

    result = rig.result.execute(version)

    assert [item.link.rule_version for item in result.simulations] == [2, 2]
    assert [item.rule_current for item in result.simulations] == [True, True]
    assert len(result.simulation_history) == 4
    for item in result.simulation_history:
        assert item.bike_rides.source == item.revenue.source == item.cost.source == "simulation"


def test_the_solve_quality_and_the_package_summary_are_in_the_advanced_group_only(
    rig: ResultRig,
) -> None:
    version = rig.finished()

    result = rig.result.execute(version)

    assert {item.group for item in result.advanced.values()} == {"advanced"}
    for name in ("solver_status", "objective_value", "gap_pct", "solution_time_s"):
        assert name in result.advanced
        assert name not in result.headline
    assert result.advanced["objective_value"].source == "model"
    assert result.advanced["package_avg_bike_price_offered"].source == "package_summary"
    assert result.advanced["package_avg_bike_price_multimodal"].source == "package_summary"
    metrics = {item.name: item.number for item in result.package_metrics}
    assert metrics["Avg Bike Price (for all offered arcs)"] is not None
    assert (
        metrics["Avg Bike Price (for all offered arcs)"].value
        == result.advanced["package_avg_bike_price_offered"].value
    )
    assert result.advanced["parameter_cost_bike"].value == 0.6
    assert result.advanced["parameter_P_bar"].value == 0.6
    assert result.advanced["parameter_theta"].value == 0.5
    assert result.solver_status_name == "OPTIMAL"
    # The fake's objective is not the model's: the terms are not returned, the residual is.
    assert not any(name.startswith("objective_term_") for name in result.advanced)
    assert result.advanced["objective_residual"].value > 1e-6


def test_the_coefficients_come_from_the_fingerprint_and_are_null_without_it(
    tmp_path: Path,
) -> None:
    with_fingerprint = ResultRig(tmp_path / "a")
    version = with_fingerprint.finished()
    coefficients = with_fingerprint.result.execute(version).coefficients
    assert coefficients is not None
    assert coefficients["ASC_PT"] is not None
    assert coefficients["ASC_PT"].value == -0.756
    assert coefficients["ASC_PT"].source == "input"

    without = ResultRig(tmp_path / "b", with_fingerprint=False)
    assert without.result.execute(without.finished()).coefficients is None


def test_a_coefficient_the_package_source_did_not_show_is_null(tmp_path: Path) -> None:
    rig = ResultRig(tmp_path)
    rig.fingerprints.clear()
    rig.fingerprints.record(replace(FAKE_FINGERPRINT, choice_coefficients={"ASC_PT": -1.0}), T0)

    coefficients = rig.result.execute(rig.finished()).coefficients

    assert coefficients is not None
    assert coefficients["ASC_PT"] is not None
    assert coefficients["ASC_BIKE"] is None


def test_the_provenance_names_the_run_the_solver_the_inputs_and_the_dates(
    rig: ResultRig,
) -> None:
    version = rig.finished()
    run = rig.rig.pricing.latest_run(version)
    assert run is not None

    provenance = rig.result.execute(version).provenance

    assert provenance.run_id == run.id
    assert provenance.derivation_version == DERIVATION_VERSION
    assert provenance.gurobi_version == "fake"
    assert provenance.licence_kind == "full"
    assert provenance.package_commit == "0" * 40
    assert provenance.package_dirty is False
    assert provenance.package_fingerprint == "f" * 64
    assert set(provenance.input_keys) == {"area", "hubs", "routes", "travellers_and_bikes"}
    assert provenance.gtfs_sha256 is not None
    assert provenance.gbfs_sha256 is not None
    assert provenance.timetable_valid_from is not None
    assert provenance.routing_date is not None
    assert provenance.routing_date_provisional is True
    assert provenance.bike_stations_fetched_at is not None


@pytest.mark.parametrize("use_case", ["result", "hub_pairs", "hubs"])
def test_an_unknown_version_is_not_found(rig: ResultRig, use_case: str) -> None:
    with pytest.raises(PricingVersionNotFound):
        getattr(rig, use_case).execute("geneva-3km.v1.Z")


@pytest.mark.parametrize("use_case", ["result", "hub_pairs", "hubs"])
def test_a_draft_has_no_result(rig: ResultRig, use_case: str) -> None:
    version = rig.version()

    with pytest.raises(ResultNotFound):
        getattr(rig, use_case).execute(version)


@pytest.mark.parametrize("state", [RunState.QUEUED, RunState.RUNNING, RunState.FAILED])
def test_a_version_with_no_priced_slot_has_no_result(rig: ResultRig, state: RunState) -> None:
    # A slot's result follows its priced-ness, never the latest run's state (retro H2 F-1): a
    # version whose day run is queued, running, or failed with nothing priced has none.
    version = rig.version()
    if state is RunState.FAILED:
        rig.settings.set_pricing_model(
            {"fail_at": {"step": "pricing_model", "code": SOLVER_NO_SOLUTION}}
        )
        assert rig.run(version).state is RunState.FAILED
    else:
        queued = rig.rig.run_pricing.execute(version)
        if state is RunState.RUNNING:
            rig.rig.runs.update(
                queued.id, lambda item: replace(item, state=state, started_at=T0, worker_id="w-1")
            )
    assert rig.rig.pricing.priced_slots(version) == frozenset()

    with pytest.raises(ResultNotFound):
        rig.result.execute(version)


def test_a_version_whose_summary_is_missing_has_no_result(rig: ResultRig) -> None:
    version = rig.finished()
    rig.rig.solves._summaries.clear()

    with pytest.raises(ResultNotFound):
        rig.result.execute(version)


def test_a_version_missing_one_of_its_two_simulations_has_no_result(rig: ResultRig) -> None:
    version = rig.finished()
    rig.rig.simulations._links = {
        slot: link for slot, link in rig.rig.simulations._links.items() if slot[2] != "flat"
    }

    with pytest.raises(ResultNotFound):
        rig.result.execute(version)


def test_a_key_that_names_no_slot_of_the_version_is_slot_unknown(rig: ResultRig) -> None:
    version = rig.finished()

    with pytest.raises(SlotUnknown):
        rig.result.execute(version, "geneva-3km.v1.tue-08")
    assert rig.result.execute(version, SLOT).slot == ResolvedSlot(SLOT)


def test_a_legacy_period_names_the_slot_of_a_one_period_version(rig: ResultRig) -> None:
    version = rig.finished()
    rig.rig.pricing.set_origin(version, "one_period")

    for key in (LEGACY_PERIOD, "mon-08"):
        assert rig.result.execute(version, key).slot == ResolvedSlot(
            SLOT, resolved_from_legacy=True
        )


def test_a_sealed_version_with_a_succeeded_run_and_no_stored_solve_has_no_result(
    rig: ResultRig,
) -> None:
    version = rig.rig.pricing.create_draft(
        "geneva-3km.v1", None, new_draft_goals(None), ONE_SLOT_DAY, None, T0
    ).id
    sealed_pricing_version(rig.rig, version, RunState.SUCCEEDED)
    simulate_under(rig.rig.simulations, version, slot_id_of(version), BalancedScore())

    with pytest.raises(ResultNotFound):
        rig.result.execute(version)


# Story h4-1, criterion 1: the slot `/result` answers on a day of thirteen slots whose 09:00
# failed, and its choosable set is the `priced` of `/slots`.


def test_a_priced_slot_named_is_the_slot_answered(rig: ResultRig) -> None:
    version = a_day_with_0900_failed(rig)

    assert rig.result.execute(version, "0800").slot == ResolvedSlot("0800")


def test_a_slot_named_and_not_priced_answers_the_first_priced_slot(rig: ResultRig) -> None:
    version = a_day_with_0900_failed(rig)

    assert rig.result.execute(version, FAILED).slot == ResolvedSlot("0600", not_priced=FAILED)


def test_no_slot_named_answers_the_first_priced_slot_defaulted(rig: ResultRig) -> None:
    version = a_day_with_0900_failed(rig)

    assert rig.result.execute(version).slot == ResolvedSlot("0600", defaulted=True)


def test_a_time_that_is_no_slot_of_the_day_is_slot_unknown(rig: ResultRig) -> None:
    version = a_day_with_0900_failed(rig)

    with pytest.raises(SlotUnknown):
        rig.result.execute(version, "0730")


def test_a_day_with_no_priced_slot_has_no_result_whatever_the_slot(rig: ResultRig) -> None:
    version = a_day_with_no_priced_slot(rig)

    for key in (None, "0800"):
        with pytest.raises(ResultNotFound):
            rig.result.execute(version, key)


def test_the_choosable_slots_are_the_priced_slots_of_the_slots_list(rig: ResultRig) -> None:
    version = a_day_with_0900_failed(rig)
    expected = [time for time in DAY_TIMES if time != FAILED]

    assert slots_priced(rig, version) == expected
    assert rig.lookup.priced_times(version) == expected
    for time in DAY_TIMES:
        answered = rig.result.execute(version, time).slot
        assert (answered.time == time) is (time in expected)


def test_a_slot_priced_under_an_earlier_rule_stays_choosable(rig: ResultRig) -> None:
    version = a_day_with_0900_failed(rig)
    simulate_under_a_later_rule(rig, version, "0800")
    # 10:00 keeps only its simulations under the earlier rule; 08:00 has both rules'.
    expected = [time for time in DAY_TIMES if time != FAILED]

    assert slots_priced(rig, version) == expected
    assert rig.lookup.priced_times(version) == expected
    assert rig.result.execute(version, "1000").slot == ResolvedSlot("1000")
    assert rig.result.execute(version, "0800").simulations[0].link.rule_version == 2


def test_a_failed_slot_run_again_and_failed_again_stays_not_choosable(rig: ResultRig) -> None:
    version = a_day_with_0900_failed(rig)
    assert rerun_failing(rig, version, FAILED).state is RunState.FAILED

    assert FAILED not in slots_priced(rig, version)
    assert slots_priced(rig, version) == rig.lookup.priced_times(version)
    assert rig.result.execute(version, FAILED).slot == ResolvedSlot("0600", not_priced=FAILED)
