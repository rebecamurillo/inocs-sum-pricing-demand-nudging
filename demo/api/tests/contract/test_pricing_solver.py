"""The PricingSolver port: one suite, run against the fake and against the real adapter on the
tiny characterisation instance (marker `characterisation`, size-limited licence). What only the
fake does (its formula, the failures and licence its settings name) is on `fake_rig`."""

import json
import shutil
import threading
from collections.abc import Mapping
from dataclasses import dataclass, field, replace
from pathlib import Path

import pytest

from pricing_demo.application.ports.pricing_solver import PricingSolver, SolveOutcome, SolveRequest
from pricing_demo.domain.failure_codes import SOLVER_NO_SOLUTION, SOLVER_SIZE_LIMITED
from pricing_demo.domain.package_metrics import INSTANCE_NAME, PACKAGE_METRIC_UNITS
from pricing_demo.domain.pricing_keys import FIXED_SOLVER_INPUTS, SOLVER_GOALS
from pricing_demo.domain.pricing_versions import new_draft_goals
from pricing_demo.domain.run_recovery import STAGE_ERROR
from pricing_demo.domain.solves import Solve, model_bike_prices
from pricing_demo.infrastructure.fakes.clock import FixedClock
from pricing_demo.infrastructure.fakes.fake_settings import InMemoryFakeSettings
from pricing_demo.infrastructure.fakes.pricing_solver import FakePricingSolver
from pricing_demo.infrastructure.fakes.waiter import FakeWaiter
from tests.support.city_files import FakeCity
from tests.support.runs import T0

GOALS = {name: new_draft_goals(None).as_dict()[name] for name in SOLVER_GOALS}
FINGERPRINT = "f" * 64


@dataclass
class Rig:
    port: PricingSolver
    folder: Path
    instance: Mapping[str, object]
    output_file: str
    # What the adapter stores besides the solution: the package's own summary of it.
    extra_files: tuple[str, ...] = field(default=(), kw_only=True)

    def solve(
        self,
        goals: Mapping[str, float] | None = None,
        stop: threading.Event | None = None,
        station_inventory: Mapping[str, float] | None = None,
    ) -> SolveOutcome:
        return self.port.solve(
            SolveRequest(
                "run-1",
                self.folder,
                goals or GOALS,
                dict(FIXED_SOLVER_INPUTS),
                FINGERPRINT,
                station_inventory=station_inventory,
            ),
            stop or threading.Event(),
        )


@dataclass
class FakeRig(Rig):
    settings: InMemoryFakeSettings


def fake_solver_rig(tmp_path: Path) -> FakeRig:
    city = FakeCity(tmp_path)
    for name in list(tmp_path.iterdir()):
        if name.name != "Instance_1.json":
            name.unlink() if name.is_file() else shutil.rmtree(name)
    settings = InMemoryFakeSettings()
    return FakeRig(
        FakePricingSolver(settings, FakeWaiter(FixedClock(T0))),
        tmp_path,
        city.files["Instance_1.json"],
        "solution.json",
        settings,
    )


@pytest.fixture
def fake_rig(tmp_path: Path) -> FakeRig:
    return fake_solver_rig(tmp_path)


@pytest.fixture(
    params=[
        pytest.param("fake", id="fake"),
        pytest.param("package", id="package", marks=pytest.mark.characterisation),
    ]
)
def rig(request: pytest.FixtureRequest, tmp_path: Path) -> Rig:
    if request.param == "fake":
        return fake_solver_rig(tmp_path)
    from pricing_demo.infrastructure.pricing_model.pricing_solver import PackagePricingSolver
    from pricing_demo.infrastructure.pricing_model.stage_child import StageChild
    from tests.characterisation.rig import tiny_instance

    folder = tiny_instance(tmp_path)
    instance = json.loads((folder / "Instance_1.json").read_text(encoding="utf-8"))
    return Rig(
        PackagePricingSolver(StageChild(), "test", "0" * 64),
        folder,
        instance,
        "optimization_instance_results.json",
        extra_files=("package_summary.json",),
    )


def solved(rig: Rig, goals: Mapping[str, float] | None = None) -> Solve:
    outcome = rig.solve(goals)
    assert outcome.failure_code is None, outcome.failure_reason
    assert not outcome.stopped
    assert outcome.solve is not None
    return outcome.solve


def arcs(rig: Rig, name: str) -> list[dict[str, object]]:
    return [arc for found in rig.instance[name].values() for arc in found]  # type: ignore[attr-defined]


def test_the_same_inputs_give_the_same_solve(rig: Rig) -> None:
    first, second = solved(rig), solved(rig)

    # How long the solver took is the one thing two runs do not share.
    assert replace(first.quality, solution_time_s=None) == replace(
        second.quality, solution_time_s=None
    )
    assert first.provenance == second.provenance
    assert first.rows == second.rows
    assert first.ods == second.ods


def test_the_solve_names_the_file_it_wrote_into_the_working_directory(rig: Rig) -> None:
    outcome = rig.solve()

    assert list(outcome.output_files) == [rig.output_file, *rig.extra_files]
    for name in rig.extra_files:
        assert (rig.folder / name).is_file()
    assert (rig.folder / rig.output_file).is_file()


def test_the_fake_writes_one_entry_per_row(fake_rig: FakeRig) -> None:
    outcome = fake_rig.solve()

    written = json.loads((fake_rig.folder / "solution.json").read_text(encoding="utf-8"))
    assert len(written) == len(outcome.solve.rows)  # type: ignore[union-attr]


def test_a_bike_option_has_a_row_only_when_the_model_offers_it_and_then_a_price(rig: Rig) -> None:
    solve = solved(rig)

    bike = [row for row in solve.rows if row.type == "PT+Bike"]
    offered = {row.arc_id for row in bike}
    every_bike_arc = {str(arc["arc_id"]) for arc in arcs(rig, "arcs_pt_bike")}
    assert offered
    assert offered <= every_bike_arc
    assert all(row.bike_price is not None and row.bike_price > 0 for row in bike)
    assert all(row.nu > 0.5 for row in bike)
    assert set(model_bike_prices(solve.rows)) == offered


def test_the_other_modes_have_a_row_for_every_option(rig: Rig) -> None:
    solve = solved(rig)

    for row_type, name in (("PT-Only", "arcs_pt_only"), ("Car", "car_paths")):
        found = {row.arc_id for row in solve.rows if row.type == row_type}
        assert found == {str(arc["arc_id"]) for arc in arcs(rig, name)}


def test_a_menu_of_one_holds_one_bike_option_per_pair_beside_public_transport_alone(
    rig: Rig,
) -> None:
    # The menu size counts the PT + bike options only; a PT-only option is always available and
    # its `nu` is the constant 1.0 (model-notes entries 33 and 34). Goals under which the
    # package's model sends travellers by bike, so that it must offer an option of each pair.
    solve = solved(
        rig,
        {
            **GOALS,
            "max_displayed_options": 1,
            "ridership_weight": 100.0,
            "cost_bike_chf": 0.0,
            "lowest_price_chf": 0.0,
            "station_balance_weight": 5.0,
        },
    )

    bike_pairs = [
        (row.origin_hub, row.destination_hub) for row in solve.rows if row.type == "PT+Bike"
    ]
    public = [row for row in solve.rows if row.type == "PT-Only"]
    assert bike_pairs
    assert len(bike_pairs) == len(set(bike_pairs))
    assert len(bike_pairs) < len(arcs(rig, "arcs_pt_bike"))
    assert {row.arc_id for row in public} == {
        str(arc["arc_id"]) for arc in arcs(rig, "arcs_pt_only")
    }
    assert {row.nu for row in public} == {1.0}
    assert set(bike_pairs) & {(row.origin_hub, row.destination_hub) for row in public}


def test_every_hub_pair_has_a_gamma(rig: Rig) -> None:
    solve = solved(rig)

    pairs = {(str(item["origin"]), str(item["destination"])) for item in rig.instance["OD_pairs"]}  # type: ignore[attr-defined]
    assert {(item.origin_hub, item.destination_hub) for item in solve.ods} == pairs


def test_the_flows_of_a_pair_add_up_to_its_demand(rig: Rig) -> None:
    solve = solved(rig)

    for item in rig.instance["OD_pairs"]:  # type: ignore[attr-defined]
        flow = sum(
            row.flow
            for row in solve.rows
            if (row.origin_hub, row.destination_hub)
            == (str(item["origin"]), str(item["destination"]))
        )
        assert flow == pytest.approx(item["demand"])


def test_goals_that_differ_give_a_different_price_on_at_least_one_offered_option(
    fake_rig: FakeRig,
) -> None:
    rig = fake_rig
    other = {**GOALS, "ridership_weight": GOALS["ridership_weight"] + 5}

    first, second = model_bike_prices(solved(rig).rows), model_bike_prices(solved(rig, other).rows)

    assert any(first[arc] != second[arc] for arc in first.keys() & second.keys())


def test_the_price_respects_the_lowest_price(fake_rig: FakeRig) -> None:
    rig = fake_rig
    high = {**GOALS, "lowest_price_chf": 50.0}

    assert set(model_bike_prices(solved(rig, high).rows).values()) == {50.0}


def test_the_solve_reports_an_optimal_solution_and_the_fingerprint_it_was_given(rig: Rig) -> None:
    solve = solved(rig)

    assert (solve.quality.solver_status, solve.quality.solver_status_name) == (2, "OPTIMAL")
    assert solve.quality.gap_pct == 0.0
    # Gurobi's SolCount is how many feasible solutions its heuristics happened to find: with the
    # model as updated on 2026-12-15 the package's solve of the tiny instance under the default
    # goals reports 2 on macOS (it reported 1 before). The port's promise is a solution; the
    # fake's count of exactly 1 is pinned in `test_the_fake_solve_is_labelled_fake`.
    assert solve.quality.sol_count >= 1
    assert solve.quality.time_limit_reached is False
    assert solve.provenance.package_fingerprint == FINGERPRINT


def test_the_fake_solve_is_labelled_fake(fake_rig: FakeRig) -> None:
    solve = solved(fake_rig)

    assert solve.quality.sol_count == 1
    assert solve.provenance.gurobi_version == "fake"
    assert solve.provenance.platform == "fake"
    assert solve.provenance.licence_kind == "full"


def test_the_licence_kind_is_the_one_the_settings_name(fake_rig: FakeRig) -> None:
    rig = fake_rig
    rig.settings.set_pricing_model({"licence_kind": "limited"})

    assert solved(rig).provenance.licence_kind == "limited"


@pytest.mark.parametrize("code", [SOLVER_SIZE_LIMITED, SOLVER_NO_SOLUTION, STAGE_ERROR])
def test_a_failure_the_settings_name_is_the_outcome_with_its_reason(
    fake_rig: FakeRig, code: str
) -> None:
    rig = fake_rig
    rig.settings.set_pricing_model({"fail_at": {"step": "pricing_model", "code": code}})

    outcome = rig.solve()

    assert outcome.failure_code == code
    assert outcome.failure_reason
    assert outcome.solve is None
    assert not (rig.folder / "solution.json").exists()


def test_a_failure_named_for_another_step_does_not_fail_the_solve(fake_rig: FakeRig) -> None:
    rig = fake_rig
    rig.settings.set_pricing_model({"fail_at": {"step": "routes", "code": STAGE_ERROR}})

    assert rig.solve().failure_code is None


def test_a_stop_signal_stops_the_solve_and_writes_nothing(rig: Rig) -> None:
    stop = threading.Event()
    stop.set()

    outcome = rig.solve(stop=stop)

    assert outcome.stopped is True
    assert outcome.solve is None
    assert not (rig.folder / rig.output_file).exists()


def test_the_model_offers_fewer_options_than_the_flat_scheme(fake_rig: FakeRig) -> None:
    offered = {row.arc_id for row in solved(fake_rig).rows if row.type == "PT+Bike"}

    assert len(offered) < len(arcs(fake_rig, "arcs_pt_bike"))


def test_the_solve_carries_the_package_summary_with_its_two_average_bike_prices(rig: Rig) -> None:
    solve = solved(rig)

    assert solve.package_summary is not None
    assert "Avg Bike Price (Multimodal, Flow ≥ 1)" in solve.package_summary
    assert "Avg Bike Price (for all offered arcs)" in solve.package_summary


def test_the_package_summary_holds_exactly_the_metrics_the_result_shows(rig: Rig) -> None:
    # On the real package too: a metric it renames, adds or drops fails here. Goals under which
    # the objective is not 0: the package leaves `Obj Value` out when it is (model-notes 31).
    solve = solved(
        rig,
        {
            **GOALS,
            "ridership_weight": 100.0,
            "cost_bike_chf": 0.0,
            "lowest_price_chf": 0.0,
            "station_balance_weight": 5.0,
        },
    )

    assert solve.package_summary is not None
    assert set(solve.package_summary) == {INSTANCE_NAME, *PACKAGE_METRIC_UNITS}


def test_the_solve_carries_the_goals_under_the_packages_names(rig: Rig) -> None:
    solve = solved(rig)

    assert solve.package_parameters["cost_bike"] == GOALS["cost_bike_chf"]
    assert solve.package_parameters["P_bar"] == GOALS["lowest_price_chf"]
    assert solve.package_parameters["theta"] == GOALS["station_balance_weight"]
    assert solve.package_parameters["ridership_weight"] == GOALS["ridership_weight"]


def test_the_fake_summary_averages_the_prices_of_the_offered_options(fake_rig: FakeRig) -> None:
    solve = solved(fake_rig)

    prices = list(model_bike_prices(solve.rows).values())
    assert solve.package_summary is not None
    assert solve.package_summary["Avg Bike Price (for all offered arcs)"] == pytest.approx(
        sum(prices) / len(prices)
    )


def test_a_start_stock_is_written_into_the_working_instance_before_the_solve(rig: Rig) -> None:
    stations = rig.instance["bike_stations"]["station_list"]  # type: ignore[index]
    stock = {str(station): 0.0 for station in stations}

    outcome = rig.solve(station_inventory=stock)

    assert outcome.failure_code is None, outcome.failure_reason
    written = json.loads((rig.folder / "Instance_1.json").read_text(encoding="utf-8"))
    assert written["bike_stations"]["station_inventory"] == stock


def test_no_start_stock_leaves_the_working_instance_as_it_was(rig: Rig) -> None:
    before = (rig.folder / "Instance_1.json").read_bytes()

    rig.solve()

    assert (rig.folder / "Instance_1.json").read_bytes() == before


def test_a_set_integrated_fare_is_charged_on_the_bike_options_only(rig: Rig) -> None:
    """Story p5-1, AC3: with `pt_fare_intermodal_chf` in the goals, a PT + bike row's total
    price is its bike price plus the integrated fare (the package's `p + pt_price_a1`); a
    PT-only row keeps the PT fare; the solve records it under the package's name."""
    intermodal = 0.5
    solve = solved(rig, {**GOALS, "pt_fare_intermodal_chf": intermodal})

    bike = [row for row in solve.rows if row.type == "PT+Bike"]
    public = [row for row in solve.rows if row.type == "PT-Only"]
    assert bike
    assert public
    for row in bike:
        assert row.total_price == pytest.approx((row.bike_price or 0.0) + intermodal)
    for row in public:
        assert row.total_price == pytest.approx(GOALS["pt_fare_chf"])
    assert solve.package_parameters["pt_price_intermodal"] == intermodal
    # Without it, the bike rows pay the PT fare and nothing is recorded under that name.
    plain = solved(rig)
    for row in (row for row in plain.rows if row.type == "PT+Bike"):
        assert row.total_price == pytest.approx((row.bike_price or 0.0) + GOALS["pt_fare_chf"])
    assert "pt_price_intermodal" not in plain.package_parameters
