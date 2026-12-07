from dataclasses import replace
from typing import Any

import pytest

from pricing_demo.domain.runs import cancel_queued
from pricing_demo.domain.traveller_simulation import BalancedScore
from tests.support.runs import later
from tests.unit.interface.http.conftest import CityInstancesApp, ResultsApp

ROUTES = ("day", "hub-pair-slot-prices")
DAY_NUMBER_KEYS = {"value", "unit", "source", "group", "runs"}


def path(version: str, name: str) -> str:
    return f"/api/v1/pricing-versions/{version}/{name}"


def day_numbers_in(node: Any) -> list[dict[str, Any]]:
    found: list[dict[str, Any]] = []
    if isinstance(node, dict):
        if set(node) == DAY_NUMBER_KEYS:
            found.append(node)
        else:
            for item in node.values():
                found.extend(day_numbers_in(item))
    elif isinstance(node, list):
        for item in node:
            found.extend(day_numbers_in(item))
    return found


def test_the_day_answers_its_slots_figures_and_compute_time(results_app: ResultsApp) -> None:
    results = results_app.results
    results.current_rule(BalancedScore())
    version = results.finished()
    # The rig's build is set succeeded by hand, with no end time: give it one.
    build = results.rig.builds.latest_build_run("geneva-3km.v1")
    assert build is not None
    results.rig.runs.update(build.id, lambda run: replace(run, finished_at=later(7200)))

    response = results_app.client.get(path(version, "day"))

    assert response.status_code == 200
    body = response.json()
    assert body["pricing_version_id"] == version
    assert (body["letter"], body["name"], body["origin"]) == ("A", "Version A", "day")
    assert body["day"] == {"date": "2025-03-10", "from": "0830", "to": "0830", "every": 60}
    assert body["flat_price"] == pytest.approx(1.0)
    assert body["lowest_price_allowed"] == pytest.approx(0.6)
    (slot,) = body["slots"]
    assert set(slot) == {"slot", "level", "is_last", "state", "failure", "summary"}
    assert (slot["slot"], slot["level"], slot["is_last"]) == ("0830", 100, True)
    assert (slot["state"], slot["failure"]) == ("summarised", None)
    mean = slot["summary"]["numbers"]["mean_bike_price"]
    assert set(mean) == {"value", "unit", "source", "group"}
    figures = body["day_figures"]
    assert figures["runs"] == 1
    assert figures["mean_bike_price"]["runs"] == 1
    assert figures["mean_bike_price"]["source"] == "derived"
    assert figures["rule_name"] == "balanced-score v1"
    numbers = day_numbers_in(figures)
    assert len(numbers) > 20
    assert {item["runs"] for item in numbers} <= {0, 1}
    assert not any("station" in name for name in figures if name != "slots")
    assert [item["slot"] for item in figures["slots"]] == ["0830"]
    time = body["compute_time"]
    (row,) = time["rows"]
    assert (row["slot"], set(row["cells"])) == (
        "0830",
        {"routes", "travellers_and_bikes", "pricing_model", "traveller_simulation"},
    )
    assert set(row["cells"]["routes"]) == {"state", "seconds"}
    assert time["totals"]["runs"] == 1
    assert time["instance_build"]["finished_on"] == later(7200).date().isoformat()
    assert time["instance_build"]["seconds"] >= 0


def test_the_day_with_no_rule_reported_reads_not_summarised(results_app: ResultsApp) -> None:
    results = results_app.results
    version = results.finished()
    results.current_rule(None)

    body = results_app.client.get(path(version, "day")).json()

    assert [item["state"] for item in body["slots"]] == ["not_summarised"]
    assert body["day_figures"] is None


def test_the_hub_pair_slot_prices_answer_every_slot_and_candidate_pair(
    results_app: ResultsApp,
) -> None:
    version = results_app.results.finished()

    response = results_app.client.get(path(version, "hub-pair-slot-prices"))

    assert response.status_code == 200
    body = response.json()
    assert body["slots"] == ["0830"]
    assert body["pairs"]
    for pair in body["pairs"]:
        assert set(pair) == {"origin_hub", "destination_hub", "cells"}
        assert set(pair["origin_hub"]) == {"id", "name"}
        (cell,) = pair["cells"]
        assert cell["slot"] == "0830"
        assert cell["state"] in {"priced", "no_bike_option"}
        if cell["state"] == "priced":
            assert cell["mean_bike_price"]["source"] == "derived"
        else:
            assert cell["mean_bike_price"] is None
    assert any(pair["cells"][0]["state"] == "priced" for pair in body["pairs"])


@pytest.mark.parametrize("route", ROUTES)
def test_an_unknown_version_is_not_found(results_app: ResultsApp, route: str) -> None:
    response = results_app.client.get(path("geneva-3km.v1.Z", route))

    assert response.status_code == 404
    assert response.json()["code"] == "pricing_version_not_found"


@pytest.mark.parametrize("route", ROUTES)
def test_a_draft_has_no_day(results_app: ResultsApp, route: str) -> None:
    version = results_app.results.version()

    response = results_app.client.get(path(version, route))

    assert response.status_code == 409
    assert response.json()["code"] == "no_result"


@pytest.mark.parametrize("route", ROUTES)
def test_a_day_run_queued_and_not_started_has_no_day(results_app: ResultsApp, route: str) -> None:
    results = results_app.results
    version = results.version()
    results.rig.run_pricing.execute(version)

    response = results_app.client.get(path(version, route))

    assert response.status_code == 409
    assert response.json()["code"] == "no_result"


@pytest.mark.parametrize("route", ROUTES)
def test_a_sealed_version_with_no_day_run_has_no_day(results_app: ResultsApp, route: str) -> None:
    results = results_app.results
    version = results.version()
    queued = results.rig.run_pricing.execute(version)
    results.rig.runs.update(queued.id, lambda run: cancel_queued(run, later(5)))

    response = results_app.client.get(path(version, route))

    assert response.status_code == 409
    assert response.json()["code"] == "no_result"


@pytest.mark.parametrize("route", ROUTES)
def test_the_city_instances_app_mounts_the_day_routes(
    instances_app: CityInstancesApp, route: str
) -> None:
    response = instances_app.client.get(path("geneva-3km.v1.A", route))

    assert response.status_code == 404
    assert response.json()["code"] == "pricing_version_not_found"
