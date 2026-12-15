import threading
from collections.abc import Mapping, Sequence
from pathlib import Path

from pricing_demo.domain.pricing_versions import new_draft_goals
from pricing_demo.domain.read_model import RouteFailure
from pricing_demo.domain.runs import StepName
from pricing_demo.infrastructure.artifact_store.local import LocalArtifactStore
from pricing_demo.infrastructure.fakes.city_preparation import FakeCityPreparation
from pricing_demo.infrastructure.fakes.fake_settings import InMemoryFakeSettings
from tests.support.builds import build_fake_city
from tests.support.pricing_versions import ONE_SLOT_DAY
from tests.support.runs import T0, make_run, step
from tests.unit.interface.http.conftest import CityInstancesApp, RunsApp
from tests.unit.interface.http.test_city_instances_routes import create

VERSION = "/api/v1/instance-versions/geneva-3km.v1"
# A slot a pricing run's routes step works on (a build's work on none).
SLOT = "geneva-3km.v1.A.0830"
FAILURES = [
    {
        "origin_hub": "H1",
        "destination_hub": "H2",
        "query": "pt_bike",
        "kind": "technical",
        "message": "timeout",
    },
    {
        "origin_hub": "H1",
        "destination_hub": "H6",
        "query": "car",
        "kind": "no_route",
        "message": "no car route",
    },
]


def built(app: CityInstancesApp, folder: Path, failures: Sequence[Mapping[str, str]] = ()) -> str:
    create(app)
    app.client.patch(VERSION, json={"min_od_distance_m": 900})
    return build_fake_city(app.rig, folder, failures)


def test_the_stations_are_listed_as_items(instances_app: CityInstancesApp, tmp_path: Path) -> None:
    built(instances_app, tmp_path)

    response = instances_app.client.get(f"{VERSION}/stations")

    assert response.status_code == 200
    items = response.json()["items"]
    assert len(items) == 42
    assert set(items[0]) == {"station_id", "kind", "name", "lat", "lon"}
    assert {item["kind"] for item in items} == {"pt", "bs"}


def test_the_hubs_are_listed_with_their_outline_and_stations(
    instances_app: CityInstancesApp, tmp_path: Path
) -> None:
    built(instances_app, tmp_path)

    items = instances_app.client.get(f"{VERSION}/hubs").json()["items"]

    assert [item["hub_id"] for item in items] == ["H1", "H2", "H3", "H4", "H5", "H6"]
    assert set(items[0]) == {
        "hub_id",
        "label",
        "lat",
        "lon",
        "outline",
        "pt_station_ids",
        "bike_station_ids",
        "lines",
    }
    assert items[0]["outline"]["type"] == "Polygon"
    assert len(items[0]["pt_station_ids"]) == 5


def seeded_as_a_four_step_build(app: CityInstancesApp, folder: Path) -> None:
    """The version as a build made before the day runs left it: its routes and travellers
    linked beside area and hubs (taken here from a slot's steps run on the fake city)."""
    rig = app.rig
    version = rig.pricing.create_draft(
        "geneva-3km.v1", None, new_draft_goals(None), ONE_SLOT_DAY, None, T0
    )
    run = rig.run_pricing.execute(version.id)
    files = LocalArtifactStore(folder)
    executor = rig.executor(
        FakeCityPreparation(InMemoryFakeSettings(), rig.waiter), files, rig.ingestion(files)
    )
    for name in (StepName.ROUTES, StepName.TRAVELLERS_AND_BIKES):
        stored = rig.runs.get(run.id)
        assert stored is not None
        item = next(candidate for candidate in stored.steps if candidate.step is name)
        assert executor.execute(stored, item, threading.Event()).failure_code is None
    for name, key in rig.artifacts.links_of_slot(f"{version.id}.0830").items():
        rig.artifacts.link("geneva-3km.v1", name, key)


def test_the_hub_pairs_list_the_versions_pairs(
    instances_app: CityInstancesApp, tmp_path: Path
) -> None:
    built(instances_app, tmp_path)

    two_steps = instances_app.client.get(f"{VERSION}/hub-pairs")

    # A build of two steps has no travellers: its hub pairs belong to each slot.
    assert (two_steps.status_code, two_steps.json()) == (200, {"items": []})
    seeded_as_a_four_step_build(instances_app, tmp_path)
    default = instances_app.client.get(f"{VERSION}/hub-pairs")
    assert default.status_code == 200
    items = default.json()["items"]
    assert len(items) == 24
    assert set(items[0]) == {"origin_hub", "destination_hub", "demand", "euclid_dist_m"}


def test_the_route_pairs_list_the_pairs_the_routes_step_routed(
    instances_app: CityInstancesApp, tmp_path: Path
) -> None:
    built(instances_app, tmp_path)

    two_steps = instances_app.client.get(f"{VERSION}/route-pairs")

    assert (two_steps.status_code, two_steps.json()) == (200, {"items": []})
    seeded_as_a_four_step_build(instances_app, tmp_path)
    response = instances_app.client.get(f"{VERSION}/route-pairs")
    assert response.status_code == 200
    items = response.json()["items"]
    assert len(items) == 24
    assert set(items[0]) == {"origin_hub", "destination_hub"}


def test_a_version_not_built_yet_has_no_route_pairs_and_an_unknown_one_is_404(
    instances_app: CityInstancesApp,
) -> None:
    create(instances_app)

    empty = instances_app.client.get(f"{VERSION}/route-pairs")
    unknown = instances_app.client.get("/api/v1/instance-versions/nope.v1/route-pairs")

    assert (empty.status_code, empty.json()) == (200, {"items": []})
    assert unknown.status_code == 404
    assert unknown.json()["code"] == "instance_version_not_found"


def test_a_version_not_built_yet_lists_nothing(instances_app: CityInstancesApp) -> None:
    create(instances_app)

    for name in ("stations", "hubs", "hub-pairs"):
        response = instances_app.client.get(f"{VERSION}/{name}")
        assert (response.status_code, response.json()) == (200, {"items": []})


def test_an_unknown_version_answers_404_instance_version_not_found(
    instances_app: CityInstancesApp,
) -> None:
    for name in ("stations", "hubs", "hub-pairs"):
        response = instances_app.client.get(f"/api/v1/instance-versions/nope.v1/{name}")
        assert response.status_code == 404
        assert response.json()["code"] == "instance_version_not_found"


def test_the_hub_pairs_route_takes_no_period(
    instances_app: CityInstancesApp, tmp_path: Path
) -> None:
    built(instances_app, tmp_path)
    paths = instances_app.client.get("/api/openapi.json").json()["paths"]
    operation = paths["/api/v1/instance-versions/{version_id}/hub-pairs"]["get"]

    with_period = instances_app.client.get(f"{VERSION}/hub-pairs", params={"period": "x.mon-08"})

    assert operation["operationId"] == "listHubPairs"
    assert "period" not in [item["name"] for item in operation.get("parameters", [])]
    assert with_period.status_code == 200
    assert with_period.json() == instances_app.client.get(f"{VERSION}/hub-pairs").json()


def test_the_route_failures_of_a_run_are_listed_with_their_slot(runs_app: RunsApp) -> None:
    runs_app.repository.add(make_run("r1", steps=(step(3, StepName.ROUTES, slot=SLOT),)))
    runs_app.route_failures.add(
        "r1", 3, SLOT, RouteFailure("H1", "H6", "car", "no_route", "no car route", 1), T0
    )
    runs_app.route_failures.add(
        "r1", 3, SLOT, RouteFailure("H1", "H2", "pt_bike", "technical", "timeout", 4), T0
    )

    response = runs_app.client.get("/api/v1/runs/r1/route-failures")

    assert response.status_code == 200
    assert response.json() == {
        "items": [
            {
                "origin_hub": "H1",
                "destination_hub": "H2",
                "query": "pt_bike",
                "kind": "technical",
                "message": "timeout",
                "attempts": 4,
                "slot": "0830",
            },
            {
                "origin_hub": "H1",
                "destination_hub": "H6",
                "query": "car",
                "kind": "no_route",
                "message": "no car route",
                "attempts": 1,
                "slot": "0830",
            },
        ]
    }


def test_a_run_without_failures_answers_an_empty_list(runs_app: RunsApp) -> None:
    runs_app.repository.add(make_run("r1"))

    response = runs_app.client.get("/api/v1/runs/r1/route-failures")

    assert (response.status_code, response.json()) == (200, {"items": []})


def test_an_unknown_run_answers_404_run_not_found(runs_app: RunsApp) -> None:
    response = runs_app.client.get("/api/v1/runs/run-9/route-failures")

    assert response.status_code == 404
    assert response.json()["code"] == "run_not_found"
