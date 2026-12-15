from collections.abc import Collection, Mapping
from typing import Any

from pricing_demo.application.ports.artifacts import Artifacts
from pricing_demo.application.ports.city_datasets import CityDatasets
from pricing_demo.application.ports.city_instances import CityInstances
from pricing_demo.application.ports.read_model import ReadModel
from pricing_demo.application.ports.route_failures import RouteFailures
from pricing_demo.application.ports.run_repository import RunRepository
from pricing_demo.application.ports.trip_reads import TripArea
from pricing_demo.domain.read_model import RouteFailure, RouteOptionRow
from pricing_demo.domain.runs import StepName, routes_step_position

_NEEDED = (StepName.AREA, StepName.HUBS)


def routing_time_of(inputs: Any) -> str | None:
    """The routing time (`HH:MM`) a routes artefact's inputs name, or None."""
    moment = inputs.get("routing_moment") if isinstance(inputs, Mapping) else None
    time = moment.get("time") if isinstance(moment, Mapping) else None
    return time if isinstance(time, str) else None


class StoredTripReads:
    """`TripReads` over the stored ports (instances, artefacts, the read model, the failures
    of the routes step and the runs), so the PostgreSQL adapter and the fake answer by the same
    rule."""

    def __init__(
        self,
        instances: CityInstances,
        datasets: CityDatasets,
        artifacts: Artifacts,
        read_model: ReadModel,
        route_failures: RouteFailures,
        runs: RunRepository,
    ) -> None:
        self._instances = instances
        self._datasets = datasets
        self._artifacts = artifacts
        self._read_model = read_model
        self._route_failures = route_failures
        self._runs = runs

    def area(self, instance_version_id: str) -> TripArea | None:
        version = self._instances.get_version(instance_version_id)
        links = self._artifacts.links_of(instance_version_id)
        if version is None or any(step not in links for step in _NEEDED):
            return None
        instance = self._instances.get_instance(version.instance_id)
        dataset = None if instance is None else self._datasets.get(instance.dataset_id)
        if dataset is None:
            return None
        hubs = self._read_model.hubs(links[StepName.HUBS])
        parameters = version.parameters
        return TripArea(
            centre=(float(parameters.center_lat), float(parameters.center_lon)),
            radius_m=float(parameters.radius_m),
            min_od_distance_m=float(parameters.min_od_distance_m),
            stations=self._read_model.stations(links[StepName.AREA]),
            hubs=hubs,
            station_hubs={
                station_id: hub.hub_id
                for hub in hubs
                for station_id in (*hub.pt_station_ids, *hub.bike_station_ids)
            },
            bus_shapes=dataset.bus_shapes.status == "generated",
        )

    def slot_hub_pairs(self, slot_id: str) -> frozenset[tuple[str, str]]:
        key = self._artifacts.links_of_slot(slot_id).get(StepName.TRAVELLERS_AND_BIKES)
        if key is None:
            return frozenset()
        return frozenset(
            (pair.origin_hub, pair.destination_hub) for pair in self._read_model.hub_pairs(key)
        )

    def pair_options(
        self, slot_id: str, origin_hub: str, destination_hub: str
    ) -> list[RouteOptionRow]:
        key = self._artifacts.links_of_slot(slot_id).get(StepName.TRAVELLERS_AND_BIKES)
        if key is None:
            return []
        return self._read_model.route_options_of_pair(key, origin_hub, destination_hub)

    def pair_options_by_slot(
        self, slot_ids: Collection[str], origin_hub: str, destination_hub: str
    ) -> Mapping[str, list[RouteOptionRow]]:
        keys = self._artifacts.links_of_slots(slot_ids, StepName.TRAVELLERS_AND_BIKES)
        options = self._read_model.route_options_of_pair_in(
            set(keys.values()), origin_hub, destination_hub
        )
        return {slot_id: options[key] for slot_id, key in keys.items() if key in options}

    def pair_failures(
        self, slot_id: str, origin_hub: str, destination_hub: str
    ) -> list[RouteFailure]:
        key = self._artifacts.links_of_slot(slot_id).get(StepName.ROUTES)
        artifact = None if key is None else self._artifacts.get(key)
        if artifact is None or artifact.run_id is None:
            return []
        run = self._runs.get(artifact.run_id)
        if run is None:
            return []
        position = routes_step_position(run, routing_time_of(artifact.inputs))
        if position is None:
            return []
        return [
            failure
            for failure in self._route_failures.of_step(run.id, position)
            if (failure.origin_hub, failure.destination_hub) == (origin_hub, destination_hub)
        ]
