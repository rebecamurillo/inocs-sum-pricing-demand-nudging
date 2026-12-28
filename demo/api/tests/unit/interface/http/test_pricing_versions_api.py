"""A pricing version's stock rule and stock scale on the API (story p1-3, AC9): set at creation
and by `PATCH` on a draft, returned by `GET`, refused out of their bounds by the domain."""

from typing import Any

from pricing_demo.domain.runs import RunState
from tests.support.pricing_versions import built_in_memory, sealed_pricing_version
from tests.unit.interface.http.conftest import CityInstancesApp

LIST = "/api/v1/instance-versions/geneva-3km.v1/pricing-versions"


def stock(body: dict[str, Any]) -> tuple[object, object]:
    return body["stock_rule"], body["stock_scale"]


def test_stock_rule_and_scale_fields(instances_app: CityInstancesApp) -> None:
    built_in_memory(instances_app.rig)
    client = instances_app.client

    # A version created without them is seeded at scale 1.
    plain = client.post(LIST, json={})
    assert plain.status_code == 201
    assert stock(plain.json()) == ("seeded", 1)

    # Set at creation, returned by GET.
    created = client.post(LIST, json={"stock_rule": "chained-stock", "stock_scale": 1.5})
    assert created.status_code == 201
    path = created.headers["Location"]
    assert stock(client.get(path).json()) == ("chained-stock", 1.5)

    # Out of bounds or unknown: 422 with the domain's code, and nothing is created.
    for body, code in (
        ({"stock_scale": 2.5}, "stock_scale_not_allowed"),
        ({"stock_scale": 0.5}, "stock_scale_not_allowed"),
        ({"stock_rule": "banana"}, "stock_rule_not_allowed"),
    ):
        refused = client.post(LIST, json=body)
        assert (refused.status_code, refused.json()["code"]) == (422, code)
    assert len(client.get(LIST).json()["items"]) == 2

    # PATCH on a draft: set, refused out of bounds (nothing stored), absent leaves it as it is.
    plain_path = plain.headers["Location"]
    patched = client.patch(plain_path, json={"stock_rule": "chained-stock", "stock_scale": 2})
    assert patched.status_code == 200
    assert stock(patched.json()) == ("chained-stock", 2)
    for body, code in (
        ({"stock_scale": 2.5}, "stock_scale_not_allowed"),
        ({"stock_rule": "banana"}, "stock_rule_not_allowed"),
    ):
        refused = client.patch(plain_path, json=body)
        assert (refused.status_code, refused.json()["code"]) == (422, code)
    assert stock(client.patch(plain_path, json={"pt_fare_chf": 3}).json()) == ("chained-stock", 2)
    # `null` is not a value of either: refused like any malformed field.
    malformed: list[dict[str, Any]] = [
        {"stock_rule": None},
        {"stock_scale": None},
        {"stock_scale": "1.5"},
    ]
    for body in malformed:
        refused = client.patch(plain_path, json=body)
        assert (refused.status_code, refused.json()["code"]) == (422, "validation_failed")
    assert stock(client.get(plain_path).json()) == ("chained-stock", 2)

    # PATCH on a sealed version is refused, whatever it sets.
    sealed_pricing_version(instances_app.rig, "geneva-3km.v1.B", RunState.SUCCEEDED)
    for body in ({"stock_rule": "seeded"}, {"stock_scale": 2.5}):
        refused = client.patch(path, json=body)
        assert (refused.status_code, refused.json()["code"]) == (409, "version_sealed")
    assert stock(client.get(path).json()) == ("chained-stock", 1.5)


def test_a_copy_keeps_the_stock_rule_and_scale_unless_it_sets_them(
    instances_app: CityInstancesApp,
) -> None:
    built_in_memory(instances_app.rig)
    client = instances_app.client
    client.post(LIST, json={"stock_rule": "chained-stock", "stock_scale": 1.5})

    copied = client.post(LIST, json={"based_on": "geneva-3km.v1.A"})
    changed = client.post(LIST, json={"based_on": "geneva-3km.v1.A", "stock_scale": 1})

    assert stock(copied.json()) == ("chained-stock", 1.5)
    assert stock(changed.json()) == ("chained-stock", 1)


def intermodal(body: dict[str, Any]) -> object:
    return body["goals"]["pt_fare_intermodal_chf"]


def test_create_with_intermodal_fare(instances_app: CityInstancesApp) -> None:
    built_in_memory(instances_app.rig)
    client = instances_app.client

    plain = client.post(LIST, json={})
    assert plain.status_code == 201
    assert intermodal(plain.json()) is None
    created = client.post(LIST, json={"pt_fare_intermodal_chf": 3.4})
    assert created.status_code == 201
    assert intermodal(client.get(created.headers["Location"]).json()) == 3.4
    # A copy keeps it.
    copied = client.post(LIST, json={"based_on": created.json()["id"]})
    assert intermodal(copied.json()) == 3.4
    # Not a number: refused, nothing created.
    refused = client.post(LIST, json={"pt_fare_intermodal_chf": "3.4"})
    assert (refused.status_code, refused.json()["code"]) == (422, "validation_failed")
    assert len(client.get(LIST).json()["items"]) == 3


def test_patch_sets_and_clears_the_intermodal_fare(instances_app: CityInstancesApp) -> None:
    built_in_memory(instances_app.rig)
    client = instances_app.client
    path = client.post(LIST, json={}).headers["Location"]

    patched = client.patch(path, json={"pt_fare_intermodal_chf": 2.5})
    assert patched.status_code == 200
    assert intermodal(patched.json()) == 2.5
    rules = {item["rule"]: item for item in patched.json()["rules"]}
    assert rules["pt_fare_intermodal_chf_zero_or_more"]["passed"] is True
    # Absent leaves it; a value below 0 is stored and reported, never corrected.
    assert intermodal(client.patch(path, json={"pt_fare_chf": 3}).json()) == 2.5
    below = client.patch(path, json={"pt_fare_intermodal_chf": -1}).json()
    assert intermodal(below) == -1
    assert {item["rule"]: item["passed"] for item in below["rules"]}[
        "pt_fare_intermodal_chf_zero_or_more"
    ] is False
    # `null` clears it: the public transport fare applies again.
    cleared = client.patch(path, json={"pt_fare_intermodal_chf": None})
    assert cleared.status_code == 200
    assert intermodal(cleared.json()) is None
    assert intermodal(client.get(path).json()) is None
    assert "pt_fare_intermodal_chf_zero_or_more" not in {
        item["rule"] for item in cleared.json()["rules"]
    }
