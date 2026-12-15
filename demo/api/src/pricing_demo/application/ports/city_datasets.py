from collections.abc import Collection, Sequence
from datetime import date
from typing import Protocol

from pricing_demo.domain.city_datasets import CityDataset


class CityDatasets(Protocol):
    def add(self, dataset: CityDataset) -> None: ...

    def list(self) -> Sequence[CityDataset]:
        """Every data set, oldest `created_at` first."""
        ...

    def get(self, dataset_id: str) -> CityDataset | None: ...

    def latest(self) -> CityDataset | None: ...

    def ids_starting_with(self, prefix: str) -> Collection[str]: ...

    def count(self) -> int: ...

    def without_service_dates(self) -> Sequence[CityDataset]:
        """Every data set whose service dates are not computed yet, oldest first."""
        ...

    def set_service_dates(self, dataset_id: str, dates: Collection[date]) -> None:
        """Store the data set's service dates, sorted."""
        ...
