from collections.abc import Callable
from dataclasses import replace
from datetime import UTC, date, datetime, timedelta
from typing import Any

import pytest

from pricing_demo.application.ports.solves import StoredResultSummary
from pricing_demo.application.use_cases.list_service_dates import ServiceDates
from pricing_demo.domain.build_plan import graph_manifest_sha256
from pricing_demo.domain.derived_result import DERIVATION_VERSION, ResultNumbers
from pricing_demo.domain.numbers import Number
from pricing_demo.domain.pair_constants import PairConstant
from pricing_demo.domain.runs import Run, RunFailure, RunKind, RunState, StepState, cancel_queued
from pricing_demo.domain.system_status import ComponentName, ComponentStatus, SystemStatus
from pricing_demo.domain.traveller_simulation import BalancedScore, SimulationRule
from pricing_demo.infrastructure.fakes.component_reports import InMemoryComponentReports
from pricing_demo.infrastructure.fakes.graph_fingerprints import (
    FAKE_GRAPH_MANIFEST,
    LIVE_ROUTER_CONFIG,
    OTHER_GTFS_SHA256,
)
from tests.support.builds import unavailable
from tests.support.day_slots import TIMES as DAY_TIMES
from tests.support.day_slots import (
    a_day_with_0900_failed,
    rerun_failing,
    simulate_under_a_later_rule,
)
from tests.support.pricing_versions import built_in_memory, sealed_pricing_version
from tests.support.simulations import simulate_under
from tests.unit.interface.http.conftest import CityInstancesApp, ResultsApp

VERSION = "geneva-3km.v1"
LIST = f"/api/v1/instance-versions/{VERSION}/pricing-versions"
DEFAULT_TIMES = [f"{hour:02d}00" for hour in range(6, 19)]
# The day of one slot at the fake data set's routing moment, the only day the interim pricing
# run accepts until the day run exists (story H2.1).
ONE_SLOT_DAY = {"date": "2025-03-10", "from": "0830", "to": "0845", "every": 60}


def built(app: CityInstancesApp) -> None:
    built_in_memory(app.rig)
    # The fake trip planner's manifest: a service window and the frozen bike feed.
    app.rig.sources.manifest = dict(FAKE_GRAPH_MANIFEST)


def test_a_draft_is_created_with_201_and_its_location(instances_app: CityInstancesApp) -> None:
    built(instances_app)

    response = instances_app.client.post(LIST, json={})

    assert response.status_code == 201
    assert response.headers["Location"] == "/api/v1/pricing-versions/geneva-3km.v1.A"
    body = response.json()
    assert [body[key] for key in ("id", "letter", "name", "status", "state")] == [
        "geneva-3km.v1.A",
        "A",
        "Version A",
        "draft",
        "draft",
    ]
    assert body["goals"] == {
        "cost_bike_chf": 0.6,
        "lowest_price_chf": 0.6,
        "ridership_weight": 8.0,
        "station_balance_weight": 0.5,
        "pt_fare_chf": 2.0,
        "car_parking_fee_chf": 2.8,
        "max_displayed_options": 10.0,
        "flat_price_kind": "per_ride",
        "flat_price_per_ride_chf": 1.0,
        "pt_fare_intermodal_chf": None,
    }
    # The default day: no date, 06:00 to 18:00 every hour, 13 slots at 100 %, each with its
    # travellers (no total: the fake build stored no pair constants).
    assert (body["day"], body["origin"]) == (
        {"date": None, "from": "0600", "to": "1800", "every": 60},
        "day",
    )
    assert body["slots"] == [
        {
            "slot": time,
            "level": 100,
            "is_last": time == "1800",
            "travellers": {"per_pair_low": 10, "per_pair_high": 70, "total": None},
        }
        for time in DEFAULT_TIMES
    ]
    assert "periods" not in body
    assert body["instance_version_id"] == VERSION
    assert all(rule["passed"] for rule in body["rules"])


def test_a_named_draft_based_on_another_copies_its_goals(instances_app: CityInstancesApp) -> None:
    built(instances_app)
    first = instances_app.client.post(LIST, json={}).json()
    instances_app.client.patch(f"/api/v1/pricing-versions/{first['id']}", json={"pt_fare_chf": 3})

    response = instances_app.client.post(LIST, json={"name": "Copy", "based_on": first["id"]})

    body = response.json()
    assert (body["letter"], body["name"], body["based_on_id"]) == ("B", "Copy", first["id"])
    assert body["goals"]["pt_fare_chf"] == 3


def test_a_version_that_is_not_built_answers_409(instances_app: CityInstancesApp) -> None:
    instances_app.rig.add_draft()

    response = instances_app.client.post(LIST, json={})

    assert (response.status_code, response.json()["code"]) == (409, "instance_not_built")


def test_an_unknown_instance_version_and_an_unknown_based_on(
    instances_app: CityInstancesApp,
) -> None:
    built(instances_app)

    missing = instances_app.client.post("/api/v1/instance-versions/x.v1/pricing-versions", json={})
    unknown = instances_app.client.post(LIST, json={"based_on": "geneva-3km.v1.Q"})

    assert (missing.status_code, missing.json()["code"]) == (404, "instance_version_not_found")
    assert (unknown.status_code, unknown.json()["code"]) == (422, "unknown_based_on")
    assert instances_app.client.post(LIST, json={"nope": 1}).status_code == 422


def test_a_change_answers_the_rule_results_and_keeps_the_value(
    instances_app: CityInstancesApp,
) -> None:
    built(instances_app)
    instances_app.client.post(LIST, json={})
    path = "/api/v1/pricing-versions/geneva-3km.v1.A"

    response = instances_app.client.patch(
        path, json={"lowest_price_chf": -0.5, "max_displayed_options": 0}
    )

    assert response.status_code == 200
    body = response.json()
    assert body["goals"]["lowest_price_chf"] == -0.5
    assert [rule["message"] for rule in body["rules"] if not rule["passed"]] == [
        "Lowest price of a ride must be 0 or more: now -0.5",
        "Bike options shown per hub pair must be at least 1: now 0",
    ]
    assert instances_app.client.get(path).json()["goals"]["lowest_price_chf"] == -0.5


def test_a_patch_refuses_what_is_not_a_goal_or_a_number(instances_app: CityInstancesApp) -> None:
    built(instances_app)
    instances_app.client.post(LIST, json={})
    path = "/api/v1/pricing-versions/geneva-3km.v1.A"

    assert instances_app.client.patch(path, json={"letter": "Z"}).status_code == 422
    assert instances_app.client.patch(path, json={"pt_fare_chf": "2"}).status_code == 422


def test_a_sealed_version_answers_409_version_sealed(instances_app: CityInstancesApp) -> None:
    built(instances_app)
    instances_app.client.post(LIST, json={})
    sealed_pricing_version(instances_app.rig, "geneva-3km.v1.A", RunState.SUCCEEDED)

    response = instances_app.client.patch(
        "/api/v1/pricing-versions/geneva-3km.v1.A", json={"pt_fare_chf": 1}
    )

    assert (response.status_code, response.json()["code"]) == (409, "version_sealed")


def test_the_list_and_the_read_carry_the_state(instances_app: CityInstancesApp) -> None:
    built(instances_app)
    instances_app.client.post(LIST, json={})
    instances_app.client.post(LIST, json={})
    sealed_pricing_version(instances_app.rig, "geneva-3km.v1.B", RunState.RUNNING)

    listed = instances_app.client.get(LIST).json()["items"]

    assert [(item["letter"], item["state"]) for item in listed] == [
        ("A", "draft"),
        ("B", "running"),
    ]
    one = instances_app.client.get("/api/v1/pricing-versions/geneva-3km.v1.B")
    assert one.json()["state"] == "running"
    assert [
        (item["queue_position"], item["slots_ended"], item["slots_priced"], item["slots_total"])
        for item in [*listed, one.json()]
    ] == [(None, None, 0, 13), (None, 0, 0, 13), (None, 0, 0, 13)]
    assert instances_app.client.get("/api/v1/pricing-versions/x.A").status_code == 404
    assert (
        instances_app.client.get("/api/v1/instance-versions/x.v1/pricing-versions").status_code
        == 404
    )


def test_a_delete_answers_204_then_404_and_409_while_a_run_is_active(
    instances_app: CityInstancesApp,
) -> None:
    built(instances_app)
    instances_app.client.post(LIST, json={})
    instances_app.client.post(LIST, json={})
    sealed_pricing_version(instances_app.rig, "geneva-3km.v1.B", RunState.QUEUED)

    active = instances_app.client.delete("/api/v1/pricing-versions/geneva-3km.v1.B")
    gone = instances_app.client.delete("/api/v1/pricing-versions/geneva-3km.v1.A")

    assert (active.status_code, active.json()["code"]) == (409, "run_active")
    assert gone.status_code == 204
    assert instances_app.client.get("/api/v1/pricing-versions/geneva-3km.v1.A").status_code == 404
    assert (
        instances_app.client.delete("/api/v1/pricing-versions/geneva-3km.v1.A").status_code == 404
    )


def test_the_menu_lists_the_letters_of_each_version(instances_app: CityInstancesApp) -> None:
    built(instances_app)
    instances_app.client.post(LIST, json={})
    instances_app.client.post(LIST, json={})

    (item,) = instances_app.client.get("/api/v1/city-instances").json()["items"]

    (version,) = item["versions"]
    assert (version["pricing_version_count"], version["pricing_version_letters"]) == (2, ["A", "B"])


def test_deleting_a_version_or_an_instance_with_pricing_versions_needs_the_flag(
    instances_app: CityInstancesApp,
) -> None:
    built(instances_app)
    instances_app.client.post(LIST, json={})
    instances_app.client.post(LIST, json={})
    version = f"/api/v1/instance-versions/{VERSION}"
    instance = "/api/v1/city-instances/geneva-3km"

    for path in (version, instance):
        refused = instances_app.client.delete(path)
        assert (refused.status_code, refused.json()["code"]) == (409, "has_pricing_versions")
        assert refused.json()["pricing_version_ids"] == ["geneva-3km.v1.A", "geneva-3km.v1.B"]
        assert instances_app.client.get(version).status_code == 200

    assert (
        instances_app.client.delete(instance + "?including_pricing_versions=true").status_code
        == 204
    )
    assert instances_app.client.get(version).status_code == 404
    assert instances_app.client.get(LIST).status_code == 404


def test_the_flag_also_deletes_a_version(instances_app: CityInstancesApp) -> None:
    built(instances_app)
    instances_app.client.post(LIST, json={})
    path = f"/api/v1/instance-versions/{VERSION}?including_pricing_versions=true"

    assert instances_app.client.delete(path).status_code == 204
    assert instances_app.client.get("/api/v1/pricing-versions/geneva-3km.v1.A").status_code == 404


def runs_path(version_id: str) -> str:
    return f"/api/v1/pricing-versions/{version_id}/runs"


def a_draft(app: CityInstancesApp) -> str:
    """A draft on the one-slot day `ONE_SLOT_DAY` (2025-03-10, its one slot at 08:30)."""
    built(app)
    return str(app.client.post(LIST, json={"day": ONE_SLOT_DAY}).json()["id"])


def test_running_a_draft_answers_202_with_the_run_and_its_location(
    instances_app: CityInstancesApp,
) -> None:
    version = a_draft(instances_app)

    response = instances_app.client.post(runs_path(version))

    assert response.status_code == 202
    body = response.json()
    assert response.headers["Location"] == f"/api/v1/runs/{body['id']}"
    assert (body["kind"], body["state"]) == ("pricing", "queued")
    assert body["subject"] == {"type": "pricing_version", "id": version}
    assert [(item["step"], item["state"], item["slot"]) for item in body["steps"]] == [
        ("routes", "pending", "0830"),
        ("travellers_and_bikes", "pending", "0830"),
        ("pricing_model", "pending", "0830"),
        ("traveller_simulation", "pending", "0830"),
    ]
    assert (body["scope"], body["slot"]) == ("day", None)
    sealed = instances_app.client.get(f"/api/v1/pricing-versions/{version}").json()
    assert (sealed["status"], sealed["state"]) == ("sealed", "queued")


def test_the_run_names_the_one_slot_of_the_version_on_its_four_steps(
    instances_app: CityInstancesApp,
) -> None:
    version = a_draft(instances_app)

    body = instances_app.client.post(runs_path(version)).json()

    assert [item["period"] for item in body["steps"]] == [f"{version}.0830"] * 4
    assert [item["slot"] for item in body["steps"]] == ["0830"] * 4


def test_a_day_on_another_date_runs_as_a_day_run(instances_app: CityInstancesApp) -> None:
    version = a_draft(instances_app)
    stored = instances_app.rig.pricing.get(version)
    assert stored is not None
    assert stored.day is not None
    instances_app.rig.pricing._versions[version] = replace(
        stored, day=replace(stored.day, date=date(2025, 3, 11))
    )

    response = instances_app.client.post(runs_path(version))

    assert response.status_code == 202
    assert instances_app.client.get(f"/api/v1/pricing-versions/{version}").json()["status"] == (
        "sealed"
    )


def test_a_draft_whose_date_is_not_set_answers_409_date_not_set(
    instances_app: CityInstancesApp,
) -> None:
    version = a_draft(instances_app)
    stored = instances_app.rig.pricing.get(version)
    assert stored is not None
    assert stored.day is not None
    instances_app.rig.pricing._versions[version] = replace(
        stored, day=replace(stored.day, date=None)
    )

    response = instances_app.client.post(runs_path(version))

    assert (response.status_code, response.json()["code"]) == (409, "date_not_set")
    assert instances_app.client.get(f"/api/v1/pricing-versions/{version}").json()["status"] == (
        "draft"
    )


def test_an_unknown_version_answers_404(instances_app: CityInstancesApp) -> None:
    response = instances_app.client.post(runs_path("geneva-3km.v1.Q"))

    assert (response.status_code, response.json()["code"]) == (404, "pricing_version_not_found")


def test_a_draft_that_breaks_a_rule_answers_409_naming_each_value_and_seals_nothing(
    instances_app: CityInstancesApp,
) -> None:
    version = a_draft(instances_app)
    instances_app.client.patch(
        f"/api/v1/pricing-versions/{version}", json={"pt_fare_chf": -1, "max_displayed_options": 0}
    )

    response = instances_app.client.post(runs_path(version))

    assert (response.status_code, response.json()["code"]) == (409, "rule_broken")
    failures = response.json()["pricing_failures"]
    assert [(item["field"], item["value"]) for item in failures] == [
        ("pt_fare_chf", -1),
        ("max_displayed_options", 0),
    ]
    assert all("now" in item["message"] for item in failures)
    assert instances_app.client.get(f"/api/v1/pricing-versions/{version}").json()["status"] == (
        "draft"
    )


def test_a_version_with_an_active_run_answers_409_run_active_with_the_run(
    instances_app: CityInstancesApp,
) -> None:
    version = a_draft(instances_app)
    first = instances_app.client.post(runs_path(version)).json()

    response = instances_app.client.post(runs_path(version))

    assert (response.status_code, response.json()["code"]) == (409, "run_active")
    assert response.json()["run_id"] == first["id"]


def test_a_version_whose_last_run_succeeded_answers_409_already_run(
    instances_app: CityInstancesApp,
) -> None:
    version = a_draft(instances_app)
    instances_app.rig.pricing.seal(version, instances_app.clock.now())
    sealed_pricing_version(instances_app.rig, version, RunState.SUCCEEDED)

    response = instances_app.client.post(runs_path(version))

    assert (response.status_code, response.json()["code"]) == (409, "already_run")


def test_a_failed_day_answers_409_already_run_and_queues_nothing(
    instances_app: CityInstancesApp,
) -> None:
    version = a_draft(instances_app)
    instances_app.rig.pricing.seal(version, instances_app.clock.now())
    sealed_pricing_version(instances_app.rig, version, RunState.FAILED)

    response = instances_app.client.post(runs_path(version))

    # A failed day is completed slot by slot: the day does not run again.
    assert (response.status_code, response.json()["code"]) == (409, "already_run")
    assert len(instances_app.rig.runs.list_by_states([RunState.QUEUED])) == 0


def test_a_component_the_run_needs_blocks_it_with_503_naming_the_reasons(
    instances_app: CityInstancesApp,
) -> None:
    version = a_draft(instances_app)
    instances_app.status.value = SystemStatus.of(
        [
            ComponentStatus.limited(ComponentName.SOLVER, "Size-limited Gurobi licence.")
            if name is ComponentName.SOLVER
            else ComponentStatus.ready(name)
            for name in ComponentName
        ]
    )

    response = instances_app.client.post(runs_path(version))

    assert (response.status_code, response.json()["code"]) == (503, "component_unavailable")
    assert response.json()["reasons"] == [
        {"component": "solver", "reason": "Size-limited Gurobi licence."}
    ]
    assert instances_app.client.get(f"/api/v1/pricing-versions/{version}").json()["status"] == (
        "draft"
    )


SIMULATIONS = "/api/v1/pricing-versions/{}/simulations"
V1 = BalancedScore()
V2 = BalancedScore(0.6, 0.4, rule_version=2)


def a_result(app: CityInstancesApp, current: BalancedScore | None = V2) -> str:
    """A sealed version whose pricing run succeeded and whose simulations used rule v1, with a
    live worker that records `current`."""
    version = a_draft(app)
    # Priced: a solve with a solution and its two simulations under rule v1.
    sealed_pricing_version(app.rig, version, RunState.SUCCEEDED, priced=True)
    app.status.value = replace(
        app.status.value,
        simulation_rule=None if current is None else SimulationRule.of(current),
    )
    return version


def test_simulating_a_version_answers_202_with_the_run_and_its_location(
    instances_app: CityInstancesApp,
) -> None:
    version = a_result(instances_app)

    response = instances_app.client.post(SIMULATIONS.format(version))

    assert response.status_code == 202
    body = response.json()
    assert response.headers["Location"] == f"/api/v1/runs/{body['id']}"
    assert (body["kind"], body["state"], body["scope"]) == ("simulation", "queued", "day")
    assert body["subject"] == {"type": "pricing_version", "id": version}
    # One step per target slot, each with its slot: the version's one priced slot.
    assert [(item["step"], item["state"], item["period"]) for item in body["steps"]] == [
        ("traveller_simulation", "pending", f"{version}.0830")
    ]


def test_simulating_an_unknown_version_answers_404(instances_app: CityInstancesApp) -> None:
    response = instances_app.client.post(SIMULATIONS.format("geneva-3km.v1.Q"))

    assert (response.status_code, response.json()["code"]) == (404, "pricing_version_not_found")


def test_simulating_a_version_with_an_active_run_answers_409_run_active_with_the_run(
    instances_app: CityInstancesApp,
) -> None:
    version = a_result(instances_app)
    first = instances_app.client.post(SIMULATIONS.format(version)).json()

    response = instances_app.client.post(SIMULATIONS.format(version))

    assert (response.status_code, response.json()["code"]) == (409, "run_active")
    assert response.json()["run_id"] == first["id"]


@pytest.mark.parametrize("state", [RunState.FAILED, RunState.CANCELLED])
def test_simulating_a_version_without_a_succeeded_pricing_run_answers_409_no_result(
    instances_app: CityInstancesApp, state: RunState
) -> None:
    version = a_draft(instances_app)
    sealed_pricing_version(instances_app.rig, version, state)

    response = instances_app.client.post(SIMULATIONS.format(version))

    assert (response.status_code, response.json()["code"]) == (409, "no_result")


def test_simulating_a_version_whose_day_run_succeeded_with_no_priced_slot_answers_409_no_result(
    instances_app: CityInstancesApp,
) -> None:
    version = a_draft(instances_app)
    sealed_pricing_version(instances_app.rig, version, RunState.SUCCEEDED)

    response = instances_app.client.post(SIMULATIONS.format(version))

    assert (response.status_code, response.json()["code"]) == (409, "no_result")


def test_simulating_a_draft_answers_409_no_result_and_queues_nothing(
    instances_app: CityInstancesApp,
) -> None:
    version = a_draft(instances_app)

    response = instances_app.client.post(SIMULATIONS.format(version))

    assert (response.status_code, response.json()["code"]) == (409, "no_result")
    assert [run.kind for run in instances_app.runs.list_by_states(list(RunState))] == [
        RunKind.BUILD
    ]


def test_simulating_a_version_already_simulated_with_the_current_rule_answers_409(
    instances_app: CityInstancesApp,
) -> None:
    version = a_result(instances_app)
    simulate_under(instances_app.rig.simulations, version, f"{version}.0830", V2)

    response = instances_app.client.post(SIMULATIONS.format(version))

    assert (response.status_code, response.json()["code"]) == (409, "simulation_current")


def test_without_a_worker_a_simulation_is_refused_with_503_naming_the_reasons(
    instances_app: CityInstancesApp,
) -> None:
    version = a_result(instances_app)
    instances_app.status.value = unavailable(ComponentName.RUNNER)

    response = instances_app.client.post(SIMULATIONS.format(version))

    assert (response.status_code, response.json()["code"]) == (503, "component_unavailable")
    assert [item["component"] for item in response.json()["reasons"]] == ["runner"]


def test_a_missing_solver_and_trip_planner_do_not_refuse_a_simulation(
    instances_app: CityInstancesApp,
) -> None:
    version = a_result(instances_app)
    instances_app.status.value = replace(
        unavailable(ComponentName.SOLVER, ComponentName.TRIP_PLANNER),
        simulation_rule=SimulationRule.of(V2),
    )

    assert instances_app.client.post(SIMULATIONS.format(version)).status_code == 202


def test_the_simulations_of_a_version_are_listed_with_their_rule_and_whether_it_is_current(
    instances_app: CityInstancesApp,
) -> None:
    version = a_result(instances_app)
    simulate_under(instances_app.rig.simulations, version, f"{version}.0830", V2)

    response = instances_app.client.get(SIMULATIONS.format(version))

    assert response.status_code == 200
    items = response.json()["items"]
    assert [
        (item["slot"], item["price_scheme"], item["rule_id"], item["rule_version"])
        for item in items
    ] == [
        ("0830", "flat", "balanced-score", 1),
        ("0830", "flat", "balanced-score", 2),
        ("0830", "model_prices", "balanced-score", 1),
        ("0830", "model_prices", "balanced-score", 2),
    ]
    assert [item["rule_current"] for item in items] == [False, True, False, True]
    assert items[0]["rule_parameters"] == {"price_weight": 0.5, "time_weight": 0.5}
    assert items[1]["rule_parameters"] == {"price_weight": 0.6, "time_weight": 0.4}
    assert set(items[0]) == {
        "slot",
        "price_scheme",
        "rule_id",
        "rule_version",
        "rule_parameters",
        "rule_current",
        "simulation_key",
        "created_at",
    }
    assert items[0]["simulation_key"].startswith(version)


def test_no_simulation_is_current_without_a_live_worker(instances_app: CityInstancesApp) -> None:
    version = a_result(instances_app, current=None)

    items = instances_app.client.get(SIMULATIONS.format(version)).json()["items"]

    assert len(items) == 2
    assert [item["rule_current"] for item in items] == [False, False]


def test_a_version_without_simulations_lists_nothing_and_an_unknown_one_is_404(
    instances_app: CityInstancesApp,
) -> None:
    version = a_draft(instances_app)

    empty = instances_app.client.get(SIMULATIONS.format(version))
    unknown = instances_app.client.get(SIMULATIONS.format("geneva-3km.v1.Q"))

    assert (empty.status_code, empty.json()) == (200, {"items": []})
    assert (unknown.status_code, unknown.json()["code"]) == (404, "pricing_version_not_found")


def test_the_version_stays_a_result_while_a_simulation_run_is_queued(
    instances_app: CityInstancesApp,
) -> None:
    version = a_result(instances_app)
    instances_app.client.post(SIMULATIONS.format(version))

    body = instances_app.client.get(f"/api/v1/pricing-versions/{version}").json()

    assert body["state"] == "result"
    assert instances_app.client.post(runs_path(version)).json()["code"] == "already_run"


def test_a_patch_stores_a_name_and_refuses_a_blank_one(instances_app: CityInstancesApp) -> None:
    built(instances_app)
    instances_app.client.post(LIST, json={})
    path = "/api/v1/pricing-versions/geneva-3km.v1.A"

    renamed = instances_app.client.patch(path, json={"name": "  Cheaper  "})

    assert renamed.status_code == 200
    assert renamed.json()["name"] == "Cheaper"
    assert instances_app.client.get(path).json()["name"] == "Cheaper"
    for blank in ("", "   "):
        assert instances_app.client.patch(path, json={"name": blank}).status_code == 422
    assert instances_app.client.get(path).json()["name"] == "Cheaper"


def test_kept_from_names_the_version_the_kept_values_came_from(
    instances_app: CityInstancesApp,
) -> None:
    built(instances_app)
    first = instances_app.client.post(LIST, json={}).json()
    assert first["kept_from"] is None
    sealed_pricing_version(instances_app.rig, first["id"], RunState.SUCCEEDED)

    second = instances_app.client.post(LIST, json={}).json()
    copy = instances_app.client.post(LIST, json={"based_on": second["id"]}).json()

    assert second["kept_from"] == {"id": first["id"], "letter": "A"}
    assert copy["kept_from"] == {"id": second["id"], "letter": "B"}
    read = instances_app.client.get(f"/api/v1/pricing-versions/{second['id']}").json()
    assert read["kept_from"] == {"id": first["id"], "letter": "A"}


def test_last_duration_is_null_then_the_seconds_of_a_done_pricing_step(
    instances_app: CityInstancesApp,
) -> None:
    built(instances_app)
    instances_app.rig.pricing.read_durations_from(instances_app.rig.instances)
    version = instances_app.client.post(LIST, json={}).json()
    path = f"/api/v1/pricing-versions/{version['id']}"
    assert instances_app.client.get(path).json()["last_duration_s"] is None

    sealed_pricing_version(instances_app.rig, version["id"], RunState.SUCCEEDED)
    instances_app.rig.runs.update(
        _only_run_id(instances_app),
        lambda run: replace(
            run,
            steps=(
                replace(
                    run.steps[0],
                    state=StepState.DONE,
                    started_at=run.queued_at,
                    finished_at=run.queued_at + timedelta(seconds=42),
                ),
            ),
        ),
    )

    assert instances_app.client.get(path).json()["last_duration_s"] == 42
    assert instances_app.client.get(LIST).json()["items"][0]["last_duration_s"] == 42


def _only_run_id(app: CityInstancesApp) -> str:
    (run,) = [r for r in app.rig.runs.list_by_states(list(RunState)) if r.kind is RunKind.PRICING]
    return run.id


def test_run_id_is_null_on_a_draft_and_names_the_latest_run_after_each_run(
    instances_app: CityInstancesApp,
) -> None:
    version = a_draft(instances_app)
    path = f"/api/v1/pricing-versions/{version}"
    assert instances_app.client.get(path).json()["run_id"] is None

    first = instances_app.client.post(runs_path(version)).json()["id"]

    assert instances_app.client.get(path).json()["run_id"] == first
    assert instances_app.client.get(LIST).json()["items"][0]["run_id"] == first

    instances_app.rig.runs.update(
        first,
        lambda run: replace(run, state=RunState.FAILED, finished_at=run.queued_at),
    )
    second = instances_app.client.post(runs_path(version)).json()["id"]

    assert second != first
    assert instances_app.client.get(path).json()["run_id"] == second


DRAFT = f"/api/v1/pricing-versions/{VERSION}.A"


def counted_dates(app: CityInstancesApp) -> list[str]:
    """Count the reads of the dates offered: the list grows by one per read."""
    calls: list[str] = []
    read: Callable[[str], ServiceDates] = app.dates.execute

    def counting(version_id: str) -> ServiceDates:
        calls.append(version_id)
        return read(version_id)

    app.dates.execute = counting  # type: ignore[method-assign]
    return calls


def a_default_draft(app: CityInstancesApp) -> dict[str, Any]:
    built(app)
    response = app.client.post(LIST, json={})
    assert response.status_code == 201
    body: dict[str, Any] = response.json()
    return body


def test_a_draft_is_created_with_its_day_and_levels_derived_by_the_server(
    instances_app: CityInstancesApp,
) -> None:
    built(instances_app)
    instances_app.pair_constants.add(
        VERSION,
        [PairConstant("h1", "h2", 12, 5.0), PairConstant("h2", "h1", 40, 6.0)],
        "baseline-per-pair v1",
    )

    response = instances_app.client.post(
        LIST,
        json={
            "day": {"date": "2025-03-10", "from": "0600", "to": "0815", "every": 60},
            "levels": {"0700": 150, "0800": 50},
        },
    )

    assert response.status_code == 201, response.text
    body = response.json()
    assert body["day"] == {"date": "2025-03-10", "from": "0600", "to": "0815", "every": 60}
    assert body["slots"] == [
        {
            "slot": "0600",
            "level": 100,
            "is_last": False,
            "travellers": {"per_pair_low": 10, "per_pair_high": 70, "total": 52},
        },
        {
            "slot": "0700",
            "level": 150,
            "is_last": False,
            "travellers": {"per_pair_low": 15, "per_pair_high": 105, "total": 18 + 60},
        },
        {
            "slot": "0800",
            "level": 50,
            "is_last": True,
            "travellers": {"per_pair_low": 5, "per_pair_high": 35, "total": 6 + 20},
        },
    ]
    assert instances_app.client.get(DRAFT).json()["slots"] == body["slots"]
    assert instances_app.client.get(LIST).json()["items"][0]["slots"] == body["slots"]


def test_a_patch_with_a_day_and_levels_replaces_the_slots(
    instances_app: CityInstancesApp,
) -> None:
    a_default_draft(instances_app)

    response = instances_app.client.patch(
        DRAFT,
        json={
            "day": {"date": "2025-03-10", "from": "0600", "to": "1800", "every": 30},
            "levels": {"1730": 200},
        },
    )

    assert response.status_code == 200, response.text
    slots = response.json()["slots"]
    assert len(slots) == 25
    assert (slots[0]["slot"], slots[-1]["slot"], slots[-1]["is_last"]) == ("0600", "1800", True)
    assert [item["slot"] for item in slots if item["level"] != 100] == ["1730"]
    assert instances_app.client.get(DRAFT).json()["slots"] == slots


def test_a_patch_with_a_day_and_no_levels_keeps_the_levels_on_the_grid(
    instances_app: CityInstancesApp,
) -> None:
    a_default_draft(instances_app)
    instances_app.client.patch(DRAFT, json={"levels": {"0700": 150, "0800": 120}})

    response = instances_app.client.patch(
        DRAFT, json={"day": {"date": None, "from": "0700", "to": "0815", "every": 60}}
    )

    assert [(item["slot"], item["level"]) for item in response.json()["slots"]] == [
        ("0700", 150),
        ("0800", 120),
    ]


@pytest.mark.parametrize(
    ("body", "code", "value"),
    [
        (
            {"day": {"date": None, "from": "0600", "to": "1810", "every": 60}},
            "time_not_allowed",
            "1810",
        ),
        (
            {"day": {"date": None, "from": "0607", "to": "1800", "every": 60}},
            "time_not_allowed",
            "0607",
        ),
        (
            {"day": {"date": None, "from": "0600", "to": "1800", "every": 45}},
            "every_not_allowed",
            "45",
        ),
        (
            {"day": {"date": None, "from": "1800", "to": "0600", "every": 60}},
            "to_not_after_from",
            "0600",
        ),
        ({"levels": {"0615": 100}}, "slot_not_on_grid", "0615"),
        ({"levels": {"0600": 155}}, "level_not_allowed", "155"),
        ({"levels": {"0600": 305}}, "level_not_allowed", "305"),
        (
            {"day": {"date": "2024-12-01", "from": "0600", "to": "1800", "every": 60}},
            "date_not_offered",
            "2024-12-01",
        ),
    ],
)
def test_a_broken_day_answers_422_naming_its_value_and_stores_nothing(
    instances_app: CityInstancesApp, body: dict[str, Any], code: str, value: str
) -> None:
    created = a_default_draft(instances_app)

    for response in (
        instances_app.client.patch(DRAFT, json=body),
        instances_app.client.post(LIST, json=body),
    ):
        assert (response.status_code, response.json()["code"]) == (422, code)
        assert value in response.json()["detail"]

    stored = instances_app.client.get(DRAFT).json()
    assert (stored["day"], stored["slots"]) == (created["day"], created["slots"])
    assert [item["letter"] for item in instances_app.client.get(LIST).json()["items"]] == ["A"]


@pytest.mark.parametrize(
    "body",
    [
        {"day": None},
        {"levels": None},
        {"day": {"date": None, "from": "0600", "to": "1800"}},
        {"day": {"date": None, "from": "0600", "to": "1800", "every": 60, "nope": 1}},
        {"levels": {"0600": "high"}},
    ],
)
def test_a_day_of_the_wrong_shape_answers_validation_failed(
    instances_app: CityInstancesApp, body: dict[str, Any]
) -> None:
    a_default_draft(instances_app)

    response = instances_app.client.patch(DRAFT, json=body)

    assert (response.status_code, response.json()["code"]) == (422, "validation_failed")


def test_a_sealed_version_answers_version_sealed_before_a_bad_time(
    instances_app: CityInstancesApp,
) -> None:
    a_default_draft(instances_app)
    sealed_pricing_version(instances_app.rig, f"{VERSION}.A", RunState.SUCCEEDED)

    response = instances_app.client.patch(
        DRAFT, json={"day": {"date": None, "from": "0600", "to": "1810", "every": 60}}
    )

    assert (response.status_code, response.json()["code"]) == (409, "version_sealed")


def test_an_unknown_version_answers_404_before_a_bad_time(
    instances_app: CityInstancesApp,
) -> None:
    built(instances_app)
    bad = {"day": {"date": None, "from": "0600", "to": "1810", "every": 60}}

    patched = instances_app.client.patch(DRAFT, json=bad)
    posted = instances_app.client.post("/api/v1/instance-versions/x.v1/pricing-versions", json=bad)

    assert (patched.status_code, patched.json()["code"]) == (404, "pricing_version_not_found")
    assert (posted.status_code, posted.json()["code"]) == (404, "instance_version_not_found")


def test_the_first_refusal_answers_and_the_dates_are_read_only_after_every_value_passed(
    instances_app: CityInstancesApp,
) -> None:
    a_default_draft(instances_app)
    calls = counted_dates(instances_app)
    not_offered = "2024-12-01"

    bad_time = instances_app.client.patch(
        DRAFT, json={"day": {"date": not_offered, "from": "0600", "to": "1810", "every": 60}}
    )
    assert (bad_time.status_code, bad_time.json()["code"]) == (422, "time_not_allowed")

    instances_app.rig.status.value = unavailable(ComponentName.TRIP_PLANNER)
    reversed_day = instances_app.client.patch(
        DRAFT, json={"day": {"date": "2025-03-10", "from": "1800", "to": "0600", "every": 60}}
    )
    assert (reversed_day.status_code, reversed_day.json()["code"]) == (422, "to_not_after_from")
    assert calls == []

    bad_level = instances_app.client.patch(
        DRAFT,
        json={
            "day": {"date": not_offered, "from": "0600", "to": "1800", "every": 60},
            "levels": {"0600": 5},
        },
    )
    assert (bad_level.status_code, bad_level.json()["code"]) == (422, "level_not_allowed")
    assert calls == []


@pytest.mark.parametrize(
    ("manifest", "trip_planner_down", "code"),
    [
        (FAKE_GRAPH_MANIFEST, True, "trip_planner_unavailable"),
        (None, False, "dates_unavailable"),
        ({**FAKE_GRAPH_MANIFEST, "gtfs_sha256": OTHER_GTFS_SHA256}, False, "timetable_mismatch"),
        ({**FAKE_GRAPH_MANIFEST, "router_config": LIVE_ROUTER_CONFIG}, False, "bike_feed_live"),
    ],
)
def test_a_date_change_while_the_dates_cannot_be_offered_answers_their_409_storing_nothing(
    instances_app: CityInstancesApp,
    manifest: dict[str, object] | None,
    trip_planner_down: bool,
    code: str,
) -> None:
    created = a_default_draft(instances_app)
    instances_app.rig.sources.manifest = manifest
    if trip_planner_down:
        instances_app.rig.status.value = unavailable(ComponentName.TRIP_PLANNER)

    response = instances_app.client.patch(
        DRAFT,
        json={
            "day": {"date": "2025-03-10", "from": "0700", "to": "0900", "every": 60},
            "levels": {"0800": 150},
            "pt_fare_chf": 9,
        },
    )
    posted = instances_app.client.post(LIST, json={"day": ONE_SLOT_DAY})

    assert (response.status_code, response.json()["code"]) == (409, code)
    assert (posted.status_code, posted.json()["code"]) == (409, code)
    stored = instances_app.client.get(DRAFT).json()
    assert (stored["day"], stored["slots"]) == (created["day"], created["slots"])
    assert stored["goals"]["pt_fare_chf"] == created["goals"]["pt_fare_chf"]
    assert len(instances_app.client.get(LIST).json()["items"]) == 1


def test_the_autosave_of_levels_times_and_goals_works_while_the_trip_planner_is_down(
    instances_app: CityInstancesApp,
) -> None:
    built(instances_app)
    instances_app.client.post(LIST, json={"day": ONE_SLOT_DAY})
    instances_app.rig.status.value = unavailable(ComponentName.TRIP_PLANNER)
    calls = counted_dates(instances_app)

    levels = instances_app.client.patch(DRAFT, json={"levels": {"0830": 120}})
    times = instances_app.client.patch(
        DRAFT,
        json={"day": {"date": "2025-03-10", "from": "0800", "to": "1000", "every": 60}},
    )
    cleared = instances_app.client.patch(
        DRAFT, json={"day": {"date": None, "from": "0800", "to": "1000", "every": 60}}
    )

    assert [item.status_code for item in (levels, times, cleared)] == [200, 200, 200]
    assert times.json()["day"]["date"] == "2025-03-10"
    assert cleared.json()["day"]["date"] is None
    assert calls == []


def test_a_draft_created_without_a_date_cannot_run(instances_app: CityInstancesApp) -> None:
    a_default_draft(instances_app)

    response = instances_app.client.post(runs_path(f"{VERSION}.A"))

    assert (response.status_code, response.json()["code"]) == (409, "date_not_set")


def test_an_instance_version_answers_no_last_slot_duration_yet(
    instances_app: CityInstancesApp,
) -> None:
    instances_app.rig.add_draft()
    path = f"/api/v1/instance-versions/{VERSION}"

    patched = instances_app.client.patch(path, json={"seed": 7})
    read = instances_app.client.get(path)

    assert (patched.status_code, read.status_code) == (200, 200)
    assert patched.json()["last_slot_duration_s"] is None
    assert read.json()["last_slot_duration_s"] is None


def slot_runs_path(version_id: str, slot: str) -> str:
    return f"/api/v1/pricing-versions/{version_id}/slots/{slot}/runs"


# The slot's four steps when its pricing model step failed (story h2-3 criterion 1).
SLOT_FAILED_AT_THE_MODEL = (
    (StepState.DONE, None),
    (StepState.DONE, None),
    (StepState.FAILED, "solver_no_solution"),
    (StepState.CANCELLED, None),
)


def a_failed_day(app: CityInstancesApp) -> str:
    """A version on `ONE_SLOT_DAY` whose day run was claimed with the trip planner's graph and
    failed, the trip planner reported."""
    version = a_draft(app)
    run_id = app.client.post(runs_path(version)).json()["id"]
    app.rig.runs.update(
        run_id,
        lambda run: replace(
            run,
            state=RunState.FAILED,
            started_at=run.queued_at,
            finished_at=run.queued_at,
            graph_manifest_sha256=graph_manifest_sha256(FAKE_GRAPH_MANIFEST),
            steps=tuple(
                replace(item, state=state, failure_code=code)
                for item, (state, code) in zip(run.steps, SLOT_FAILED_AT_THE_MODEL, strict=True)
            ),
        ),
    )
    app.rig.reports.write(ComponentStatus.ready(ComponentName.TRIP_PLANNER), "w-1", app.clock.now())
    return version


def test_running_a_slot_again_answers_202_with_the_run_and_its_location(
    instances_app: CityInstancesApp,
) -> None:
    version = a_failed_day(instances_app)

    response = instances_app.client.post(slot_runs_path(version, "0830"))

    assert response.status_code == 202
    body = response.json()
    assert response.headers["Location"] == f"/api/v1/runs/{body['id']}"
    assert (body["kind"], body["state"], body["scope"], body["slot"]) == (
        "pricing",
        "queued",
        "slot",
        "0830",
    )
    assert [(item["step"], item["slot"]) for item in body["steps"]] == [
        ("routes", "0830"),
        ("travellers_and_bikes", "0830"),
        ("pricing_model", "0830"),
        ("traveller_simulation", "0830"),
    ]


def test_day_run_id_names_the_day_run_and_a_slot_run_again_never_replaces_it(
    instances_app: CityInstancesApp,
) -> None:
    # Retro H2 F-2: S-2's failed or cancelled card reads the day run, not the latest run.
    version = a_failed_day(instances_app)
    path = f"/api/v1/pricing-versions/{version}"
    day_run = instances_app.client.get(path).json()["run_id"]

    rerun = instances_app.client.post(slot_runs_path(version, "0830")).json()["id"]
    instances_app.rig.runs.update(rerun, lambda run: cancel_queued(run, run.queued_at))

    body = instances_app.client.get(path).json()
    assert (body["run_id"], body["day_run_id"]) == (rerun, day_run)


def test_a_day_run_cancelled_while_queued_and_never_claimed_is_no_day_run(
    instances_app: CityInstancesApp,
) -> None:
    version = a_draft(instances_app)
    path = f"/api/v1/pricing-versions/{version}"
    assert instances_app.client.get(path).json()["day_run_id"] is None
    queued = instances_app.client.post(runs_path(version)).json()["id"]
    assert instances_app.client.get(path).json()["day_run_id"] == queued

    instances_app.rig.runs.update(queued, lambda run: cancel_queued(run, run.queued_at))

    body = instances_app.client.get(path).json()
    assert (body["run_id"], body["day_run_id"]) == (queued, None)


def test_running_a_slot_again_answers_404_and_422_for_an_unknown_version_and_slot(
    instances_app: CityInstancesApp,
) -> None:
    version = a_failed_day(instances_app)

    unknown = instances_app.client.post(slot_runs_path("geneva-3km.v1.Q", "0830"))
    no_slot = instances_app.client.post(slot_runs_path(version, "0930"))

    assert (unknown.status_code, unknown.json()["code"]) == (404, "pricing_version_not_found")
    assert (no_slot.status_code, no_slot.json()["code"]) == (422, "slot_unknown")


def test_running_a_slot_of_a_draft_answers_409_no_day_run(
    instances_app: CityInstancesApp,
) -> None:
    version = a_draft(instances_app)

    response = instances_app.client.post(slot_runs_path(version, "0830"))

    assert (response.status_code, response.json()["code"]) == (409, "no_day_run")


@pytest.mark.parametrize(
    ("change", "code"),
    [
        (
            lambda run: replace(
                run, failure=RunFailure("routes", "date_not_served", "The date is not served.")
            ),
            "date_not_served",
        ),
        (lambda run: replace(run, graph_manifest_sha256="0" * 64), "graph_changed"),
    ],
)
def test_running_a_slot_again_answers_409_from_the_day_run(
    instances_app: CityInstancesApp, change: Callable[[Run], Run], code: str
) -> None:
    version = a_failed_day(instances_app)
    (day_run,) = instances_app.rig.runs.list_by_states([RunState.FAILED])
    instances_app.rig.runs.update(day_run.id, change)

    response = instances_app.client.post(slot_runs_path(version, "0830"))

    assert (response.status_code, response.json()["code"]) == (409, code)


def test_running_a_slot_again_while_a_run_is_active_answers_409_run_active(
    instances_app: CityInstancesApp,
) -> None:
    version = a_failed_day(instances_app)
    first = instances_app.client.post(slot_runs_path(version, "0830")).json()

    response = instances_app.client.post(slot_runs_path(version, "0830"))

    assert (response.status_code, response.json()["code"]) == (409, "run_active")
    assert response.json()["run_id"] == first["id"]


def test_running_a_priced_slot_again_answers_409_slot_priced(
    instances_app: CityInstancesApp,
) -> None:
    version = a_draft(instances_app)
    sealed_pricing_version(instances_app.rig, version, RunState.SUCCEEDED, priced=True)

    response = instances_app.client.post(slot_runs_path(version, "0830"))

    assert (response.status_code, response.json()["code"]) == (409, "slot_priced")


def test_running_a_slot_again_without_a_trip_planner_report_answers_503_naming_it(
    instances_app: CityInstancesApp,
) -> None:
    version = a_failed_day(instances_app)
    instances_app.rig.reports = InMemoryComponentReports()
    instances_app.rig.run_pricing_slot._reports = instances_app.rig.reports

    response = instances_app.client.post(slot_runs_path(version, "0830"))

    assert (response.status_code, response.json()["code"]) == (503, "component_unavailable")
    assert response.json()["detail"] == (
        "The build needs components that are not available. "
        "trip_planner: The runner has not reported the trip planner."
    )
    assert response.json()["reasons"] == [
        {"component": "trip_planner", "reason": "The runner has not reported the trip planner."}
    ]


def test_running_a_slot_again_without_a_graph_answers_409_graph_changed(
    instances_app: CityInstancesApp,
) -> None:
    version = a_failed_day(instances_app)
    instances_app.rig.sources.manifest = None

    response = instances_app.client.post(slot_runs_path(version, "0830"))

    assert (response.status_code, response.json()["code"]) == (409, "graph_changed")


def test_running_a_slot_again_without_a_component_it_needs_answers_503(
    instances_app: CityInstancesApp,
) -> None:
    version = a_failed_day(instances_app)
    instances_app.status.value = unavailable(ComponentName.SOLVER)

    response = instances_app.client.post(slot_runs_path(version, "0830"))

    assert (response.status_code, response.json()["code"]) == (503, "component_unavailable")
    assert response.json()["reasons"] == [{"component": "solver", "reason": "solver is down."}]


def unpriced_runs_path(version_id: str) -> str:
    return f"/api/v1/pricing-versions/{version_id}/unpriced-slots/runs"


def test_running_the_slots_not_priced_answers_202_with_one_run_of_scope_slots(
    instances_app: CityInstancesApp,
) -> None:
    version = a_failed_day(instances_app)
    path = f"/api/v1/pricing-versions/{version}"
    day_run = instances_app.client.get(path).json()["day_run_id"]

    response = instances_app.client.post(unpriced_runs_path(version))

    assert response.status_code == 202
    body = response.json()
    assert response.headers["Location"] == f"/api/v1/runs/{body['id']}"
    assert (body["kind"], body["state"], body["scope"], body["slot"]) == (
        "pricing",
        "queued",
        "slots",
        None,
    )
    assert [(item["step"], item["slot"]) for item in body["steps"]] == [
        ("routes", "0830"),
        ("travellers_and_bikes", "0830"),
        ("pricing_model", "0830"),
        ("traveller_simulation", "0830"),
    ]
    assert [(item["slot"], item["state"]) for item in body["slots"]] == [("0830", "waiting")]
    read = instances_app.client.get(path).json()
    assert (read["run_id"], read["day_run_id"]) == (body["id"], day_run)
    slots = instances_app.client.get(f"{path}/slots").json()["slots"]
    assert [(item["slot"], item["state"]) for item in slots] == [("0830", "waiting")]


def test_running_the_slots_not_priced_answers_404_and_409_as_a_slot_run_does(
    instances_app: CityInstancesApp,
) -> None:
    unknown = instances_app.client.post(unpriced_runs_path("geneva-3km.v1.Q"))
    version = a_failed_day(instances_app)
    # The version's own run first, then a second version: a draft.
    draft = instances_app.client.post(
        f"/api/v1/instance-versions/{version.rsplit('.', 1)[0]}/pricing-versions", json={}
    ).json()["id"]
    no_day = instances_app.client.post(unpriced_runs_path(draft))
    first = instances_app.client.post(unpriced_runs_path(version)).json()
    active = instances_app.client.post(unpriced_runs_path(version))

    assert (unknown.status_code, unknown.json()["code"]) == (404, "pricing_version_not_found")
    assert (no_day.status_code, no_day.json()["code"]) == (409, "no_day_run")
    assert (active.status_code, active.json()["code"]) == (409, "run_active")
    assert active.json()["run_id"] == first["id"]


def test_running_the_slots_not_priced_of_a_priced_day_answers_409_all_slots_priced(
    instances_app: CityInstancesApp,
) -> None:
    version = a_draft(instances_app)
    sealed_pricing_version(instances_app.rig, version, RunState.SUCCEEDED, priced=True)

    response = instances_app.client.post(unpriced_runs_path(version))

    assert (response.status_code, response.json()["code"]) == (409, "all_slots_priced")


def test_running_the_slots_not_priced_without_a_graph_answers_409_graph_changed(
    instances_app: CityInstancesApp,
) -> None:
    version = a_failed_day(instances_app)
    instances_app.rig.sources.manifest = None

    response = instances_app.client.post(unpriced_runs_path(version))

    assert (response.status_code, response.json()["code"]) == (409, "graph_changed")


def test_the_slots_answer_each_slot_merged_and_the_version_state(
    instances_app: CityInstancesApp,
) -> None:
    version = a_failed_day(instances_app)
    (day_run,) = instances_app.rig.runs.list_by_states([RunState.FAILED])

    body = instances_app.client.get(f"/api/v1/pricing-versions/{version}/slots").json()

    assert body["slots"] == [
        {
            "slot": "0830",
            "level": 100,
            "is_last": True,
            "state": "failed",
            "priced": False,
            "current_step": None,
            "run_id": day_run.id,
            "failure": body["slots"][0]["failure"],
            "mean_bike_price": None,
        }
    ]
    assert body["slots"][0]["failure"]["code"] == "solver_no_solution"
    assert body["slots"][0]["failure"]["step"] == "pricing_model"
    assert {key: value for key, value in body.items() if key != "slots"} == {
        "state": "failed",
        "queue_position": None,
        "slots_ended": None,
        "slots_priced": 0,
        "slots_total": 1,
    }
    queued = instances_app.client.post(slot_runs_path(version, "0830")).json()
    rerun = instances_app.client.get(f"/api/v1/pricing-versions/{version}/slots").json()
    assert (rerun["slots"][0]["state"], rerun["slots"][0]["run_id"]) == ("waiting", queued["id"])
    assert rerun["state"] == "failed"


def test_the_slots_of_a_priced_version_read_done_and_the_version_a_result(
    instances_app: CityInstancesApp,
) -> None:
    version = a_draft(instances_app)
    sealed_pricing_version(instances_app.rig, version, RunState.SUCCEEDED, priced=True)

    body = instances_app.client.get(f"/api/v1/pricing-versions/{version}/slots").json()
    one = instances_app.client.get(f"/api/v1/pricing-versions/{version}").json()

    assert [(item["state"], item["priced"]) for item in body["slots"]] == [("done", True)]
    assert (body["state"], body["slots_priced"], body["slots_total"]) == ("result", 1, 1)
    assert (one["state"], one["slots_priced"], one["slots_total"]) == ("result", 1, 1)
    # Its solve has no result summary yet: the price is not computed.
    assert body["slots"][0]["mean_bike_price"] is None


def summary_of_slot(
    app: CityInstancesApp, version: str, numbers: dict[str, Number], derivation_version: int
) -> None:
    app.rig.solves.store_summary(
        StoredResultSummary(
            f"solve-{version}.0830",
            derivation_version,
            ResultNumbers(numbers, (), (), None, None),
            None,
            later_than_t0(),
        )
    )


def later_than_t0() -> datetime:
    return datetime(2026, 11, 27, tzinfo=UTC)


def test_a_priced_slot_answers_its_mean_bike_price_at_the_current_derivation_version(
    instances_app: CityInstancesApp,
) -> None:
    version = a_draft(instances_app)
    sealed_pricing_version(instances_app.rig, version, RunState.SUCCEEDED, priced=True)
    mean = Number(2.345, "chf_per_bike_leg", "derived", "headline")
    summary_of_slot(instances_app, version, {"mean_bike_price": mean}, DERIVATION_VERSION)

    body = instances_app.client.get(f"/api/v1/pricing-versions/{version}/slots").json()

    assert body["slots"][0]["mean_bike_price"] == {
        "value": 2.345,
        "unit": "chf_per_bike_leg",
        "source": "derived",
    }


def test_a_priced_slot_with_no_bike_ride_answers_a_null_mean_bike_price_value(
    instances_app: CityInstancesApp,
) -> None:
    version = a_draft(instances_app)
    sealed_pricing_version(instances_app.rig, version, RunState.SUCCEEDED, priced=True)
    summary_of_slot(instances_app, version, {}, DERIVATION_VERSION)

    body = instances_app.client.get(f"/api/v1/pricing-versions/{version}/slots").json()

    assert body["slots"][0]["mean_bike_price"] == {
        "value": None,
        "unit": "chf_per_bike_leg",
        "source": "derived",
    }


def test_a_summary_of_another_derivation_version_gives_no_mean_bike_price(
    instances_app: CityInstancesApp,
) -> None:
    version = a_draft(instances_app)
    sealed_pricing_version(instances_app.rig, version, RunState.SUCCEEDED, priced=True)
    mean = Number(2.345, "chf_per_bike_leg", "derived", "headline")
    summary_of_slot(instances_app, version, {"mean_bike_price": mean}, DERIVATION_VERSION + 1)

    body = instances_app.client.get(f"/api/v1/pricing-versions/{version}/slots").json()

    assert body["slots"][0]["mean_bike_price"] is None


def test_the_slots_of_an_unknown_version_answer_404(instances_app: CityInstancesApp) -> None:
    response = instances_app.client.get("/api/v1/pricing-versions/geneva-3km.v1.Q/slots")

    assert (response.status_code, response.json()["code"]) == (404, "pricing_version_not_found")


def test_the_slots_priced_are_the_slots_the_result_routes_answer(
    results_app: ResultsApp,
) -> None:
    # Story h4-1, criterion 1: one "priced" predicate. A day of thirteen slots whose 09:00
    # failed, ran again and failed again; 10:00 simulated again under a later rule.
    rig = results_app.results
    version = a_day_with_0900_failed(rig)
    simulate_under_a_later_rule(rig, version, "1000")
    rerun_failing(rig, version, "0900")

    body = results_app.client.get(f"/api/v1/pricing-versions/{version}/slots").json()

    assert all(isinstance(item["priced"], bool) for item in body["slots"])
    assert [(item["slot"], item["priced"]) for item in body["slots"]] == [
        (time, time != "0900") for time in DAY_TIMES
    ]
    assert body["slots_priced"] == len(DAY_TIMES) - 1
    for item in body["slots"]:
        answered = results_app.client.get(
            f"/api/v1/pricing-versions/{version}/result", params={"period": item["slot"]}
        ).json()
        assert (answered["slot"] == item["slot"]) is item["priced"]
