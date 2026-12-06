from typing import Any

import pytest

from tests.unit.interface.http.conftest import ResultsApp
from tests.unit.interface.http.test_pricing_result_routes import NUMBER_KEYS, SOURCES, numbers_in

URL = "/api/v1/route-options"


@pytest.fixture
def version(results_app: ResultsApp) -> str:
    """A finished pricing version: its slot's options are read through its `slot_steps` row."""
    return results_app.results.finished()


def get(app: ResultsApp, version: str, **params: str) -> Any:
    return app.client.get(
        URL,
        params={
            "pricing_version": version,
            "origin_hub": "H1",
            "destination_hub": "H3",
            **params,
        },
    )


def test_a_pair_answers_its_options_with_line_kinds_and_line_string_geometry(
    results_app: ResultsApp, version: str
) -> None:
    response = get(results_app, version)

    assert response.status_code == 200
    body = response.json()
    assert (body["slot"], body["slot_defaulted"]) == ("0830", True)
    assert body["bus_shapes"] is True
    assert sorted(item["mode"] for item in body["items"]) == ["car", "pt_bike", "pt_only"]
    legs = [leg for item in body["items"] for leg in item["legs"]]
    assert {leg["line_kind"] for leg in legs} <= {"street_path", "timetable_shape", "straight_line"}
    assert {"street_path", "timetable_shape"} <= {leg["line_kind"] for leg in legs}
    geometry = legs[0]["geometry"]
    assert geometry["type"] == "LineString"
    lon, lat = geometry["coordinates"][0]
    assert 6.0 < lon < 6.3
    assert 46.0 < lat < 46.4


def test_every_number_of_the_options_has_value_unit_source_and_group(
    results_app: ResultsApp, version: str
) -> None:
    found = numbers_in(get(results_app, version).json())

    assert found
    assert all(set(item) == NUMBER_KEYS for item in found)
    assert {item["source"] for item in found} <= SOURCES


def test_the_slot_of_the_version_is_accepted(results_app: ResultsApp, version: str) -> None:
    response = get(results_app, version, period="0830")

    assert response.status_code == 200
    assert (response.json()["slot"], response.json()["slot_defaulted"]) == ("0830", False)


def test_the_legacy_key_names_the_slot_of_a_one_period_version(
    results_app: ResultsApp, version: str
) -> None:
    results_app.results.rig.pricing.set_origin(version, "one_period")

    response = get(results_app, version, period="mon-08")

    assert response.status_code == 200
    assert (response.json()["slot"], response.json()["slot_resolved_from_legacy"]) == (
        "0830",
        True,
    )


def test_a_key_that_names_no_slot_of_the_version_is_422_slot_unknown(
    results_app: ResultsApp, version: str
) -> None:
    response = get(results_app, version, period="tue-17")

    assert response.status_code == 422
    assert response.json()["code"] == "slot_unknown"


def test_an_unknown_pricing_version_is_404(results_app: ResultsApp) -> None:
    response = get(results_app, "nope.v1.A")

    assert response.status_code == 404
    assert response.json()["code"] == "pricing_version_not_found"


def test_a_version_without_a_slot_with_a_result_is_404_no_result(
    results_app: ResultsApp,
) -> None:
    draft = results_app.results.version()

    response = get(results_app, draft)

    assert response.status_code == 404
    assert response.json()["code"] == "no_result"


def test_a_pair_that_is_not_in_the_slot_is_404(results_app: ResultsApp, version: str) -> None:
    response = get(results_app, version, origin_hub="H3", destination_hub="H4")

    assert response.status_code == 404
    assert response.json()["code"] == "hub_pair_not_found"


def test_a_missing_hub_is_a_validation_problem(results_app: ResultsApp, version: str) -> None:
    response = results_app.client.get(URL, params={"pricing_version": version})

    assert response.status_code == 422
    assert response.json()["code"] == "validation_failed"
