from collections.abc import Callable
from dataclasses import dataclass
from datetime import date

from pricing_demo.application.ports.build_sources import BuildSources
from pricing_demo.application.ports.city_datasets import CityDatasets
from pricing_demo.application.ports.city_instances import CityInstances
from pricing_demo.domain.city_datasets import (
    BikeFeedLive,
    DatesUnavailable,
    TimetableMismatch,
    TripPlannerUnavailable,
)
from pricing_demo.domain.city_instances import InstanceVersionNotFound
from pricing_demo.domain.system_status import ComponentName, SystemStatus
from pricing_demo.domain.trip_planner_graph import (
    ServiceWindow,
    bike_feed_is_frozen,
    dates_in_window,
    service_window,
    timetable_matches,
)


@dataclass(frozen=True)
class ServiceDates:
    """The dates a day may be priced on, sorted, and the trip planner's service window."""

    dates: tuple[date, ...]
    window: ServiceWindow


class ListServiceDates:
    """The service dates of an instance version's data set that the trip planner serves.

    The checks run in order, and the first that fails answers: the trip planner is ready, it
    reports a manifest, the manifest is of the data set's timetable, it reads the frozen bike
    feed, it has a service window, the data set's service dates are stored. The dates are
    never computed here: the import and the worker's start store them.
    """

    def __init__(
        self,
        instances: CityInstances,
        datasets: CityDatasets,
        sources: BuildSources,
        status: Callable[[], SystemStatus],
    ) -> None:
        self._instances = instances
        self._datasets = datasets
        self._sources = sources
        self._status = status

    def execute(self, version_id: str) -> ServiceDates:
        version = self._instances.get_version(version_id)
        instance = None if version is None else self._instances.get_instance(version.instance_id)
        dataset = None if instance is None else self._datasets.get(instance.dataset_id)
        if dataset is None:
            raise InstanceVersionNotFound(version_id)
        if not self._status().verdict_for(frozenset({ComponentName.TRIP_PLANNER})).allowed:
            raise TripPlannerUnavailable()
        manifest = self._sources.graph_manifest()
        if manifest is None:
            raise DatesUnavailable("the trip planner reports no graph manifest.")
        if not timetable_matches(manifest, dataset.gtfs):
            raise TimetableMismatch()
        if not bike_feed_is_frozen(manifest):
            raise BikeFeedLive()
        window = service_window(manifest)
        if window is None:
            raise DatesUnavailable("the trip planner's graph has no service window.")
        if dataset.service_dates is None:
            raise DatesUnavailable("the data set's service dates are not computed yet.")
        return ServiceDates(dates_in_window(dataset.service_dates, window), window)
