import logging

from pricing_demo.application.ports.city_datasets import CityDatasets
from pricing_demo.application.ports.city_source_files import DatasetFiles, TimetableReader

logger = logging.getLogger(__name__)


class BackfillServiceDates:
    """Compute the service dates of every data set imported before they were stored, from its
    stored timetable copy."""

    def __init__(
        self, datasets: CityDatasets, timetable: TimetableReader, files: DatasetFiles
    ) -> None:
        self._datasets = datasets
        self._timetable = timetable
        self._files = files

    def execute(self) -> None:
        """A data set whose copy cannot be read is logged with its id and left without dates;
        the others are still filled."""
        for dataset in self._datasets.without_service_dates():
            try:
                copy = self._files.resolve(dataset.gtfs.file)
                self._datasets.set_service_dates(dataset.id, self._timetable.service_dates(copy))
            except Exception:
                logger.exception(
                    "The service dates of city data set %s could not be computed", dataset.id
                )
