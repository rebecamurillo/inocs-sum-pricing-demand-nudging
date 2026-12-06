import zipfile
from dataclasses import replace
from datetime import date
from pathlib import Path

import pytest

from pricing_demo.application.use_cases.backfill_service_dates import BackfillServiceDates
from pricing_demo.application.use_cases.recover_interrupted_runs import RecoverInterruptedRuns
from pricing_demo.application.use_cases.run_worker import RunWorker
from pricing_demo.domain.city_datasets import CityDataset
from pricing_demo.infrastructure.city_data.files import LocalDatasetFiles
from pricing_demo.infrastructure.city_data.gtfs import ZipTimetableReader
from pricing_demo.infrastructure.fakes.city_datasets import InMemoryCityDatasets, fake_city_dataset
from tests.support.city_data import zip_gtfs
from tests.support.reporting import REPORT_EVERY, quiet_fingerprint, quiet_report
from tests.support.runs import T0, later
from tests.unit.application.test_worker_loop import ConstantsRig, stale_run

# The synthetic feed's one service runs Monday to Friday from 2024-12-15 to 2025-12-13.
FIRST_WEEKDAY, LAST_WEEKDAY = date(2024, 12, 16), date(2025, 12, 12)


def stored_without_dates(
    datasets: InMemoryCityDatasets, data_dir: Path, dataset_id: str, **zip_options: object
) -> CityDataset:
    dataset = replace(fake_city_dataset(dataset_id, T0), service_dates=None)
    zip_gtfs(data_dir / dataset.gtfs.file, **zip_options)  # type: ignore[arg-type]
    datasets.add(dataset)
    return dataset


def backfill(datasets: InMemoryCityDatasets, data_dir: Path) -> BackfillServiceDates:
    return BackfillServiceDates(datasets, ZipTimetableReader(), LocalDatasetFiles(data_dir))


def dates_of(datasets: InMemoryCityDatasets, dataset_id: str) -> tuple[date, ...] | None:
    found = datasets.get(dataset_id)
    assert found is not None
    return found.service_dates


def test_a_data_set_without_service_dates_gets_those_of_its_stored_copy(tmp_path: Path) -> None:
    datasets = InMemoryCityDatasets()
    stored_without_dates(datasets, tmp_path, "a")

    backfill(datasets, tmp_path).execute()

    found = dates_of(datasets, "a")
    assert found is not None
    assert (found[0], found[-1]) == (FIRST_WEEKDAY, LAST_WEEKDAY)
    assert all(day.weekday() < 5 for day in found)
    assert list(found) == sorted(found)
    assert datasets.without_service_dates() == []


def test_a_copy_without_calendar_files_has_no_service_date(tmp_path: Path) -> None:
    datasets = InMemoryCityDatasets()
    stored_without_dates(datasets, tmp_path, "a", without=("calendar.txt",))

    backfill(datasets, tmp_path).execute()

    assert dates_of(datasets, "a") == ()


def test_a_copy_with_calendar_dates_only_has_its_additions(tmp_path: Path) -> None:
    datasets = InMemoryCityDatasets()
    dataset = stored_without_dates(datasets, tmp_path, "a", without=("calendar.txt",))
    with zipfile.ZipFile(tmp_path / dataset.gtfs.file, "a") as archive:
        archive.writestr(
            "calendar_dates.txt",
            "service_id,date,exception_type\nX,20250310,1\nX,20250311,1\nX,20250311,2\n",
        )

    backfill(datasets, tmp_path).execute()

    assert dates_of(datasets, "a") == (date(2025, 3, 10),)


def test_a_data_set_that_has_service_dates_is_left_as_it_is(tmp_path: Path) -> None:
    datasets = InMemoryCityDatasets()
    filled = fake_city_dataset("filled", T0)
    datasets.add(filled)

    backfill(datasets, tmp_path).execute()

    assert datasets.get("filled") == filled


def test_a_copy_that_cannot_be_read_is_logged_and_the_next_is_filled(
    tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    datasets = InMemoryCityDatasets()
    datasets.add(replace(fake_city_dataset("missing", T0), service_dates=None))
    broken = stored_without_dates(datasets, tmp_path, "broken")
    (tmp_path / broken.gtfs.file).write_bytes(b"not a zip")
    stored_without_dates(datasets, tmp_path, "good")

    backfill(datasets, tmp_path).execute()

    assert dates_of(datasets, "missing") is None
    assert dates_of(datasets, "broken") is None
    assert dates_of(datasets, "good")
    assert "missing" in caplog.text
    assert "broken" in caplog.text


def test_a_second_backfill_changes_nothing(tmp_path: Path) -> None:
    datasets = InMemoryCityDatasets()
    stored_without_dates(datasets, tmp_path, "a")
    use_case = backfill(datasets, tmp_path)
    use_case.execute()
    first = datasets.list()

    use_case.execute()

    assert datasets.list() == first


class OrderedDatasets(InMemoryCityDatasets):
    """Records what the pair-constants backfill and the collection had done when the service
    dates were stored."""

    def __init__(self, rig: ConstantsRig) -> None:
        super().__init__()
        self.rig = rig
        self.seen: list[tuple[bool, int]] = []

    def set_service_dates(self, dataset_id: str, dates: object) -> None:
        self.seen.append((self.rig.constants.has("geneva-3km.v2"), len(self.rig.collect.calls)))
        super().set_service_dates(dataset_id, dates)  # type: ignore[arg-type]


def worker_with_service_dates(rig: ConstantsRig, service_dates: BackfillServiceDates) -> None:
    rig.worker = RunWorker(
        rig.identity,
        rig.workers,
        RecoverInterruptedRuns(rig.runs, rig.clock),
        rig.process,
        quiet_report(rig.clock),
        REPORT_EVERY,
        rig.clock,
        rig.waiter,
        quiet_fingerprint(rig.clock),
        collect=rig.collect,  # type: ignore[arg-type]
        pair_constants=rig.recorder,
        service_dates=service_dates,
    )


def test_the_worker_fills_the_service_dates_once_at_its_start_after_the_pair_constants(
    tmp_path: Path,
) -> None:
    rig = ConstantsRig()
    datasets = OrderedDatasets(rig)
    stored_without_dates(datasets, tmp_path, "a")
    worker_with_service_dates(rig, backfill(datasets, tmp_path))
    rig.clock.set(later(1000))
    rig.runs.add(stale_run("stale", heartbeat_age=120))

    rig.worker.start()
    rig.stop_at(1003)
    rig.worker.run(rig.until)

    # Once, after the pair constants of both versions and before the collection.
    assert datasets.seen == [(True, 0)]
    assert rig.collect.calls == [later(1000)]
    assert dates_of(datasets, "a")


class FailingBackfill(BackfillServiceDates):
    def execute(self) -> None:
        raise RuntimeError("the data sets cannot be listed")


def test_a_backfill_that_fails_is_logged_and_the_worker_goes_on(
    tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    rig = ConstantsRig()
    worker_with_service_dates(rig, FailingBackfill(*backfill_parts(tmp_path)))

    rig.worker.start()

    assert "service dates" in caplog.text
    assert rig.collect.calls == [T0]


def backfill_parts(
    data_dir: Path,
) -> tuple[InMemoryCityDatasets, ZipTimetableReader, LocalDatasetFiles]:
    return InMemoryCityDatasets(), ZipTimetableReader(), LocalDatasetFiles(data_dir)


@pytest.mark.parametrize(
    "without",
    [(), ("calendar.txt",), ("calendar_dates.txt",), ("calendar.txt", "calendar_dates.txt")],
    ids=["both files", "no calendar.txt", "no calendar_dates.txt", "neither file"],
)
def test_the_import_stores_the_service_dates_of_its_stored_copy(
    tmp_path: Path, without: tuple[str, ...]
) -> None:
    from tests.unit.application.test_import_city_data import Rig as ImportRig

    rig = ImportRig(tmp_path)
    rig.gtfs = zip_gtfs(tmp_path / "source" / "tpg_gtfs.zip", without=without)

    dataset = rig.use_case().execute(rig.gtfs, rig.osm)

    copy = rig.data_dir / dataset.gtfs.file
    expected = tuple(sorted(ZipTimetableReader().service_dates(copy)))
    assert dataset.service_dates == expected
    assert rig.datasets.get(dataset.id) == dataset
    if "calendar.txt" not in without:
        assert expected
        assert (expected[0], expected[-1]) == (FIRST_WEEKDAY, LAST_WEEKDAY)
    if without == ("calendar.txt", "calendar_dates.txt"):
        assert dataset.service_dates == ()
