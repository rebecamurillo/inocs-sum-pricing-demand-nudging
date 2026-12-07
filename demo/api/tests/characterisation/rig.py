"""What the characterisation tests share: the committed synthetic city, packed the way a city
data set is stored, and the real `CityPreparation` on it."""

import json
import shutil
import threading
import zipfile
from collections.abc import Mapping
from dataclasses import dataclass, field, replace
from pathlib import Path
from typing import Any

from pricing_demo.application.ports.city_preparation import PreparationRequest, SlotMoment
from pricing_demo.application.ports.step_executor import StepOutcome, StopSignal
from pricing_demo.domain.build_plan import SLOT_STEPS
from pricing_demo.domain.city_datasets import CityDataset
from pricing_demo.domain.city_instances import first_period, parameters_from_defaults
from pricing_demo.domain.runs import StepName
from pricing_demo.infrastructure.fakes.city_datasets import fake_city_dataset
from pricing_demo.infrastructure.fakes.package_fingerprints import FAKE_FINGERPRINT
from pricing_demo.infrastructure.pricing_model.city_preparation import PackageCityPreparation
from pricing_demo.infrastructure.pricing_model.stage_child import StageChild
from tests.support.runs import T0

FIXTURES = Path(__file__).parent / "fixtures"
# `demo/` is three folders above `demo/api/tests/characterisation`.
GENEVA_GTFS = (
    Path(__file__).resolve().parents[4]
    / "Geneva_Complete_Link_Instances_and_Optimization"
    / "OTP2_Geneva_Instances"
    / "tpg_gtfs.zip"
)
GBFS_FIXTURE = (
    Path(__file__).resolve().parents[2]
    / "src/pricing_demo/infrastructure/fakes/fixtures/gbfs_station_information.json"
)

# The file the package's `generate_instance` writes in `build` (seed 1), copied unchanged: the
# unit tests of the rewrite read it, and `test_stages.py` checks the rig still writes it.
PACKAGE_INSTANCE = (
    Path(__file__).resolve().parents[1]
    / "unit/infrastructure/pricing_model/fixtures/Instance_1.json"
)


def _package_draws() -> tuple[dict[str, int], dict[str, float]]:
    """The demand and the car parking time the package draws for each pair of the committed
    routes with seed 1. A slot carrying exactly these leaves the package's file as it wrote it,
    so the solves pinned on the tiny instance stay the package's own."""
    instance = json.loads(PACKAGE_INSTANCE.read_text(encoding="utf-8"))
    demand = {
        f"{item['origin']}_{item['destination']}": int(item["demand"])
        for item in instance["OD_pairs"]
    }
    parking = {
        key: float(arcs[0]["parking_time_min"]) for key, arcs in instance["car_paths"].items()
    }
    return demand, parking


PACKAGE_DEMAND, PACKAGE_PARKING = _package_draws()


def zip_feed(folder: Path, target: Path) -> None:
    with zipfile.ZipFile(target, "w") as archive:
        for item in sorted(folder.iterdir()):
            archive.write(item, item.name)


@dataclass
class City:
    """A data directory holding one data set's two files, and the port that reads it."""

    data_dir: Path
    dataset: CityDataset
    port: PackageCityPreparation
    # What a travellers request carries for the slot, keyed `{origin}_{destination}`; by default
    # the package's own draws for the committed routes. `replace` the city to change them.
    slot_demand: Mapping[str, int] = field(default_factory=lambda: dict(PACKAGE_DEMAND))
    parking: Mapping[str, float] = field(default_factory=lambda: dict(PACKAGE_PARKING))

    def request(self, folder: Path, step: StepName, **changes: float) -> PreparationRequest:
        folder.mkdir(parents=True, exist_ok=True)
        parameters = parameters_from_defaults(FAKE_FINGERPRINT.defaults, self.dataset.preset)
        travellers = step is StepName.TRAVELLERS_AND_BIKES
        return PreparationRequest(
            "run-1",
            step,
            folder,
            replace(parameters, **changes),
            self.dataset,
            self.slot if step in SLOT_STEPS else None,
            dict(self.slot_demand) if travellers else {},
            dict(self.parking) if travellers else {},
        )

    @property
    def slot(self) -> SlotMoment:
        """A slot at the data set's routing moment: the routes are asked on its date and time."""
        period = first_period("geneva-3km.v1", self.dataset)
        return SlotMoment(
            "geneva-3km.v1.A.0830", period.routing_date, period.routing_time.strftime("%H%M"), 100
        )

    def prepare(
        self, folder: Path, step: StepName, stop: StopSignal, **changes: float
    ) -> StepOutcome:
        return self.port.prepare(self.request(folder, step, **changes), lambda d, t: None, stop)


def make_city(
    data_dir: Path,
    gtfs: Path | None,
    gbfs: Path,
    name: str = "synthetic",
    otp_url: str = "http://127.0.0.1:9/otp/gtfs/v1",
    **settings: float,
) -> City:
    """`gtfs` is a zip to use in place (`None`: zip the synthetic feed into the data set)."""
    folder = data_dir / "datasets" / name
    folder.mkdir(parents=True)
    gbfs_copy = folder / "station_information.json"
    shutil.copyfile(gbfs, gbfs_copy)
    if gtfs is None:
        gtfs_copy = folder / "gtfs.zip"
        zip_feed(FIXTURES / "gtfs", gtfs_copy)
        file = str(gtfs_copy.relative_to(data_dir))
    else:
        file = str(gtfs.resolve().relative_to(data_dir.resolve(), walk_up=True))
    base = fake_city_dataset(name, T0)
    dataset = replace(
        base,
        gtfs=replace(base.gtfs, file=file),
        gbfs=replace(base.gbfs, file=str(gbfs_copy.relative_to(data_dir))),
    )
    port = PackageCityPreparation(data_dir, StageChild(), otp_url, **settings)  # type: ignore[arg-type]
    return City(data_dir, dataset, port)


NEVER = threading.Event()


def build(city: City, folder: Path) -> dict[StepName, Any]:
    """Steps 1, 2 and 4 of a build on the synthetic city, with the committed routes in place of
    step 3: the tiny instance (two hub pairs, `Instance_1.json`) the solver tests read."""
    outcomes = {}
    for step in (StepName.AREA, StepName.HUBS):
        outcomes[step] = city.prepare(folder, step, NEVER)
    shutil.copyfile(FIXTURES / "od_routes.json", folder / "od_routes.json")
    shutil.copyfile(FIXTURES / "od_geometry.json", folder / "od_geometry.json")
    outcomes[StepName.TRAVELLERS_AND_BIKES] = city.prepare(
        folder, StepName.TRAVELLERS_AND_BIKES, NEVER, seed=1
    )
    return outcomes


def tiny_instance(root: Path) -> Path:
    """A working directory holding the tiny instance, built by the real adapter."""
    city = make_city(root / "data", None, FIXTURES / "gbfs_station_information.json")
    folder = root / "w"
    outcomes = build(city, folder)
    failed = {step: item.failure_reason for step, item in outcomes.items() if item.failure_code}
    assert not failed, failed
    return folder
