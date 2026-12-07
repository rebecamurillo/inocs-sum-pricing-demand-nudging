"""`POST /pricing-versions/{id}/runs` refuses a trip planner that reads a live bike feed
(story h2-3, criterion 7)."""

from pricing_demo.domain.runs import RunState
from pricing_demo.domain.system_status import ComponentName
from pricing_demo.infrastructure.fakes.graph_fingerprints import (
    FAKE_GRAPH_MANIFEST,
    LIVE_ROUTER_CONFIG,
)
from tests.support.builds import unavailable
from tests.support.pricing_versions import sealed_pricing_version
from tests.unit.interface.http.conftest import CityInstancesApp
from tests.unit.interface.http.test_pricing_versions_routes import a_draft, runs_path

LIVE_MANIFEST = {**FAKE_GRAPH_MANIFEST, "router_config": LIVE_ROUTER_CONFIG}


def test_a_live_bike_feed_answers_409_bike_feed_live_and_queues_nothing(
    instances_app: CityInstancesApp,
) -> None:
    version = a_draft(instances_app)
    instances_app.rig.reported.manifest = LIVE_MANIFEST

    response = instances_app.client.post(runs_path(version))

    assert (response.status_code, response.json()["code"]) == (409, "bike_feed_live")
    assert instances_app.rig.pricing.latest_run(version) is None
    assert instances_app.rig.pricing.get(version).status == "draft"  # type: ignore[union-attr]


def test_already_run_comes_before_bike_feed_live(instances_app: CityInstancesApp) -> None:
    version = a_draft(instances_app)
    instances_app.rig.pricing.seal(version, instances_app.clock.now())
    sealed_pricing_version(instances_app.rig, version, RunState.SUCCEEDED)
    instances_app.rig.reported.manifest = LIVE_MANIFEST

    response = instances_app.client.post(runs_path(version))

    assert (response.status_code, response.json()["code"]) == (409, "already_run")


def test_bike_feed_live_comes_before_component_unavailable(
    instances_app: CityInstancesApp,
) -> None:
    version = a_draft(instances_app)
    instances_app.rig.reported.manifest = LIVE_MANIFEST
    instances_app.status.value = unavailable(ComponentName.SOLVER)

    response = instances_app.client.post(runs_path(version))

    assert (response.status_code, response.json()["code"]) == (409, "bike_feed_live")
