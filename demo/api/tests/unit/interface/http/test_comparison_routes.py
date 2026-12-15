from dataclasses import replace
from typing import Any

from pricing_demo.domain.traveller_simulation import BalancedScore
from tests.support.day_slots import (
    FAILED,
    TIMES,
    a_day_with_0900_failed,
    a_day_with_no_priced_slot,
)
from tests.unit.interface.http.conftest import ResultsApp
from tests.unit.interface.http.test_pricing_result_routes import NUMBER_KEYS, SOURCES, numbers_in

GOALS = [
    "cost_bike_chf",
    "lowest_price_chf",
    "ridership_weight",
    "station_balance_weight",
    "pt_fare_chf",
    "car_parking_fee_chf",
    "max_displayed_options",
    "flat_price_per_ride_chf",
]


def compare(app: ResultsApp, *ids: str, query: str = "") -> Any:
    return app.client.get(
        "/api/v1/comparisons",
        params={"pricing_versions": ",".join(ids)} | ({"period": query} if query else {}),
    )


def test_two_versions_answer_200_with_the_top_level_facts_and_every_number_sourced(
    results_app: ResultsApp,
) -> None:
    a = results_app.results.finished()
    b = results_app.results.finished(cost_bike_chf=0.7)

    response = compare(results_app, b, a)

    assert response.status_code == 200
    body = response.json()
    assert body["instance_version"] == {"id": "geneva-3km.v1", "name": "Geneva 3 km v1"}
    assert (body["slot"], body["date"], body["slot_defaulted"]) == ("0830", "2025-03-10", True)
    assert (body["slot_not_priced"], body["slot_resolved_from_legacy"]) == (None, False)
    assert [item["letter"] for item in body["versions"]] == ["A", "B"]
    first = body["versions"][0]
    assert first["id"] == a
    assert first["name"]
    assert list(first["goals"]) == GOALS
    assert {item["source"] for item in first["goals"].values()} == {"input"}
    assert first["goals"]["pt_fare_chf"]["unit"] == "chf"
    assert first["goals"]["max_displayed_options"]["unit"] == "none"
    assert [item["price_scheme"] for item in first["simulations"]] == ["model_prices", "flat"]
    assert first["simulations"][0]["rule_current"] is False
    assert first["package"]["fingerprint"]
    assert [item["name"] for item in body["groups"]] == [
        "simulated",
        "model",
        "derived",
        "goals_that_differ",
        "solver",
    ]
    found = numbers_in(body)
    assert len(found) > 100
    assert all(set(item) == NUMBER_KEYS for item in found)
    assert {item["source"] for item in found} <= SOURCES
    assert {item["group"] for item in found} <= {"headline", "advanced"}
    assert body["pair_differences"]["a"] == "A"
    assert body["pair_differences"]["b"] == "B"
    assert body["identical_solves"] == []
    # A and B share one stored flat simulation but not the cost of one ride: two references.
    references = body["flat_references"]
    assert [item["letters"] for item in references] == [["A"], ["B"]]
    assert references[0]["simulation_key"] == references[1]["simulation_key"]
    assert references[0]["id"] != references[1]["id"]
    assert [item["cost_bike_chf"] for item in references] == [
        {"value": 0.6, "unit": "chf", "source": "input", "group": "headline"},
        {"value": 0.7, "unit": "chf", "source": "input", "group": "headline"},
    ]
    assert [item["flat_reference"] for item in body["versions"]] == [
        item["id"] for item in references
    ]
    row = body["groups"][0]["rows"][0]
    assert set(row) == {"key", "values", "changes", "flats", "best"}


def test_four_versions_answer_200_in_letter_order(results_app: ResultsApp) -> None:
    ids = [results_app.results.finished(cost_bike_chf=0.5 + 0.1 * index) for index in range(4)]

    response = compare(results_app, *reversed(ids))

    assert response.status_code == 200
    assert [item["letter"] for item in response.json()["versions"]] == ["A", "B", "C", "D"]


def test_an_unknown_version_answers_404(results_app: ResultsApp) -> None:
    a = results_app.results.finished()

    response = compare(results_app, a, "geneva-3km.v1.Z")

    assert response.status_code == 404
    assert response.json()["code"] == "pricing_version_not_found"


def test_versions_of_two_instance_versions_answer_409_different_instances(
    results_app: ResultsApp,
) -> None:
    a = results_app.results.finished()
    draft = results_app.results.version()
    pricing = results_app.results.rig.pricing
    stored = pricing.get(draft)
    assert stored is not None
    pricing._versions[draft] = replace(stored, instance_version_id="geneva-3km.v2")

    response = compare(results_app, a, draft)

    assert response.status_code == 409
    assert response.json()["code"] == "different_instances"


def test_a_version_without_a_result_answers_409_no_result(results_app: ResultsApp) -> None:
    a = results_app.results.finished()
    draft = results_app.results.version()

    response = compare(results_app, a, draft)

    assert response.status_code == 409
    assert response.json()["code"] == "no_result"


def test_one_or_five_versions_answer_422(results_app: ResultsApp) -> None:
    ids = [results_app.results.finished() for _ in range(5)]

    for chosen in (ids[:1], ids):
        response = compare(results_app, *chosen)
        assert response.status_code == 422
        assert response.json()["code"] == "version_count_out_of_range"


def test_the_contract_documents_the_route_with_200_404_409_and_422(
    results_app: ResultsApp,
) -> None:
    schema = results_app.client.app.openapi()  # type: ignore[attr-defined]

    operation = schema["paths"]["/api/v1/comparisons"]["get"]

    assert {"200", "404", "409", "422"} <= set(operation["responses"])


def test_a_slot_one_of_two_grids_lacks_answers_200_with_slot_present_false(
    results_app: ResultsApp,
) -> None:
    a, b = results_app.results.finished(), a_day_with_0900_failed(results_app.results)

    response = compare(results_app, a, b, query="0830")

    assert response.status_code == 200
    body = response.json()
    assert (body["slot"], body["slot_defaulted"], body["slot_not_priced"]) == ("0830", False, None)
    first, second = body["versions"]
    assert (first["slot_present"], first["slot_state"], first["slot_level"]) == (
        True,
        "priced",
        100,
    )
    assert (second["slot_present"], second["slot_state"], second["slot_level"]) == (
        False,
        None,
        None,
    )
    assert second["nearest_slots"] == {"before": "0800", "after": "1000"}
    assert first["nearest_slots"] == {"before": None, "after": None}
    assert (second["flat_reference"], second["solve_key"], second["package"]) == (None, None, None)
    assert (second["simulations"], second["model_split"]) == ([], None)
    assert first["flat_reference"] is not None
    assert [item["date"] for item in body["versions"]] == ["2025-03-10", "2025-03-10"]
    assert second["day"] == {"date": "2025-03-10", "from": "0600", "to": "1800", "every": 60}
    assert (first["origin"], second["origin"]) == ("day", "day")
    assert body["pair_differences"] == {"a": None, "b": None, "pairs": []}
    assert body["hub_differences"] == []


def test_a_slot_not_priced_in_one_version_answers_200_with_slot_state_not_priced(
    results_app: ResultsApp,
) -> None:
    a, b = results_app.results.finished(), a_day_with_0900_failed(results_app.results)

    response = compare(results_app, a, b, query=FAILED)

    assert response.status_code == 200
    body = response.json()
    assert body["slot"] == FAILED
    assert [(item["slot_present"], item["slot_state"]) for item in body["versions"]] == [
        (False, None),
        (True, "not_priced"),
    ]
    # No version priced at 09:00: no table and no differences.
    assert (body["groups"], body["flat_references"], body["identical_solves"]) == ([], [], [])
    assert body["pair_differences"] == {"a": None, "b": None, "pairs": []}


def test_each_version_answers_its_day_line_with_sourced_means(results_app: ResultsApp) -> None:
    a, b = results_app.results.finished(), a_day_with_0900_failed(results_app.results)
    results_app.results.current_rule(BalancedScore())

    body = compare(results_app, a, b, query="0800").json()

    line = body["versions"][1]["day_line"]
    assert [item["slot"] for item in line] == list(TIMES)
    assert set(line[0]) == {"slot", "is_last", "state", "mean_bike_price"}
    assert line[-1]["is_last"] is True
    failed = next(item for item in line if item["slot"] == FAILED)
    assert (failed["state"], failed["mean_bike_price"]) == ("not_priced", None)
    mean = line[0]["mean_bike_price"]
    assert (line[0]["state"], mean["unit"], mean["source"]) == (
        "priced",
        "chf_per_bike_leg",
        "derived",
    )
    assert body["versions"][0]["day_line"][0]["slot"] == "0830"


def test_without_a_slot_the_earliest_priced_time_among_the_versions_is_defaulted(
    results_app: ResultsApp,
) -> None:
    a, b = results_app.results.finished(), a_day_with_0900_failed(results_app.results)

    body = compare(results_app, a, b).json()

    assert (body["slot"], body["slot_defaulted"]) == ("0600", True)
    assert [item["slot_present"] for item in body["versions"]] == [False, True]


def test_a_value_neither_hhmm_nor_a_legacy_key_of_a_migrated_version_is_422_slot_unknown(
    results_app: ResultsApp,
) -> None:
    a, b = results_app.results.finished(), a_day_with_0900_failed(results_app.results)

    for key in ("sun-03", "mon-08", "2400"):
        response = compare(results_app, a, b, query=key)
        assert response.status_code == 422
        assert response.json()["code"] == "slot_unknown"


def test_a_legacy_key_reads_0830_in_every_version_when_one_is_migrated(
    results_app: ResultsApp,
) -> None:
    a, b = results_app.results.finished(), a_day_with_0900_failed(results_app.results)
    results_app.results.rig.pricing.set_origin(a, "one_period")

    body = compare(results_app, a, b, query="mon-08").json()

    assert (body["slot"], body["slot_resolved_from_legacy"]) == ("0830", True)
    assert [item["slot_present"] for item in body["versions"]] == [True, False]


def test_a_sealed_version_with_no_priced_slot_is_409_no_result(results_app: ResultsApp) -> None:
    a, b = results_app.results.finished(), a_day_with_no_priced_slot(results_app.results)

    response = compare(results_app, a, b, query="0830")

    assert response.status_code == 409
    assert response.json()["code"] == "no_result"


def test_a_named_slot_of_both_versions_is_compared(results_app: ResultsApp) -> None:
    a = results_app.results.finished()
    b = results_app.results.finished(cost_bike_chf=0.7)

    body = compare(results_app, a, b, query="0830").json()

    assert (body["slot"], body["slot_defaulted"]) == ("0830", False)
    assert [item["slot_state"] for item in body["versions"]] == ["priced", "priced"]
