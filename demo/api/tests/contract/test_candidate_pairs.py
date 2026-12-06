"""The CandidatePairs port: one suite, against the fake and against the real adapter (marker
`characterisation`: the package's `generate_od_pairs` in a stage child, on the hubs the real
adapter builds from the committed fixtures)."""

import json
import shutil
import threading
from dataclasses import dataclass
from pathlib import Path

import pytest

from pricing_demo.application.ports.artifacts import Artifact
from pricing_demo.application.ports.candidate_pairs import CandidatePairs
from pricing_demo.application.ports.city_preparation import PreparationRequest
from pricing_demo.domain.runs import StepName
from pricing_demo.infrastructure.fakes.artifacts import InMemoryArtifacts
from pricing_demo.infrastructure.fakes.candidate_pairs import FakeCandidatePairs
from pricing_demo.infrastructure.fakes.city_preparation import (
    FakeCityPreparation,
    haversine_m,
    hub_pairs,
)
from pricing_demo.infrastructure.fakes.fake_settings import InMemoryFakeSettings
from pricing_demo.infrastructure.pricing_model.candidate_pairs import (
    CandidatePairsFailed,
    PackageCandidatePairs,
)
from pricing_demo.infrastructure.pricing_model.stage_child import StageChild
from pricing_demo.infrastructure.waiter import SystemWaiter
from tests.characterisation.rig import FIXTURES, NEVER, make_city
from tests.contract.test_city_preparation import DATASET, PARAMETERS, PERIOD
from tests.support.runs import T0

KEY = "hubs-key"
# Below the closest pair of both cities (the fake's H1 and H2 are 300 m apart): every pair
# either adapter answers is at least this far apart.
MIN_DISTANCE_M = 250.0
# The fake city's pair count: 30 ordered pairs of six hubs minus the six not requested. The e2e
# scenario of the baseline names the same number.
FAKE_PAIR_COUNT = 24


@dataclass
class Rig:
    port: CandidatePairs
    # The stored hubs artefact's folder, whose key is `KEY`.
    folder: Path
    real: bool

    def positions(self) -> dict[str, tuple[float, float]]:
        hubs = json.loads((self.folder / "hubs.geojson").read_text(encoding="utf-8"))
        return {
            str(item["properties"]["hub_id"]): (
                item["geometry"]["coordinates"][1],
                item["geometry"]["coordinates"][0],
            )
            for item in hubs["features"]
        }


def _artifact(path: str) -> Artifact:
    return Artifact(KEY, StepName.HUBS, {}, (), path, "f" * 64, T0)


def fake_rig(root: Path) -> Rig:
    folder = root / "artifacts" / "hubs" / KEY
    folder.mkdir(parents=True)
    request = PreparationRequest("run-1", StepName.HUBS, folder, PARAMETERS, DATASET, PERIOD)
    outcome = FakeCityPreparation(InMemoryFakeSettings(), SystemWaiter()).prepare(
        request, lambda done, total: None, threading.Event()
    )
    assert outcome.failure_code is None
    return Rig(FakeCandidatePairs(), folder, False)


def real_rig(root: Path) -> Rig:
    data_dir = root / "data"
    city = make_city(data_dir, None, FIXTURES / "gbfs_station_information.json")
    working = root / "w"
    for step in (StepName.AREA, StepName.HUBS):
        outcome = city.prepare(working, step, NEVER)
        assert outcome.failure_code is None, outcome.failure_reason
    folder = data_dir / "artifacts" / "hubs" / KEY
    folder.mkdir(parents=True)
    shutil.copyfile(working / "hubs.geojson", folder / "hubs.geojson")
    artifacts = InMemoryArtifacts()
    artifacts.add(_artifact(str(folder.relative_to(data_dir))))
    return Rig(PackageCandidatePairs(artifacts, data_dir, StageChild()), folder, True)


@pytest.fixture(
    params=[
        pytest.param("fake", id="fake"),
        pytest.param("real", id="real", marks=pytest.mark.characterisation),
    ]
)
def rig(request: pytest.FixtureRequest, tmp_path: Path) -> Rig:
    return fake_rig(tmp_path) if request.param == "fake" else real_rig(tmp_path)


def test_the_pairs_are_ordered_pairs_of_two_different_hubs_of_the_hubs_file(rig: Rig) -> None:
    pairs = rig.port.pairs(KEY, MIN_DISTANCE_M)

    hubs = rig.positions()
    assert pairs
    assert len(set(pairs)) == len(pairs)
    for origin, destination in pairs:
        assert isinstance(origin, str)
        assert isinstance(destination, str)
        assert origin != destination
        assert {origin, destination} <= set(hubs)


def test_every_pair_is_at_least_the_minimum_distance_apart(rig: Rig) -> None:
    hubs = rig.positions()

    for origin, destination in rig.port.pairs(KEY, MIN_DISTANCE_M):
        assert haversine_m(hubs[origin], hubs[destination]) >= MIN_DISTANCE_M


def test_the_pairs_of_a_key_and_of_its_folder_agree(rig: Rig) -> None:
    assert rig.port.pairs(KEY, MIN_DISTANCE_M) == rig.port.pairs_in(rig.folder, MIN_DISTANCE_M)


def test_the_fake_answers_the_pairs_its_routes_step_answers(tmp_path: Path) -> None:
    rig = fake_rig(tmp_path)

    pairs = rig.port.pairs(KEY, MIN_DISTANCE_M)

    assert pairs == list(hub_pairs())
    assert len(pairs) == FAKE_PAIR_COUNT


@pytest.mark.characterisation
def test_the_real_adapter_leaves_out_the_pairs_closer_than_the_minimum(tmp_path: Path) -> None:
    rig = real_rig(tmp_path)
    hubs = rig.positions()
    farthest = max(haversine_m(hubs[a], hubs[b]) for a in hubs for b in hubs if a != b)

    assert rig.port.pairs(KEY, farthest + 1) == []
    assert len(rig.port.pairs(KEY, 0)) == len(hubs) * (len(hubs) - 1)


@pytest.mark.characterisation
def test_the_real_adapter_reports_a_missing_artefact_or_hubs_file(tmp_path: Path) -> None:
    rig = real_rig(tmp_path)

    with pytest.raises(CandidatePairsFailed):
        rig.port.pairs("unknown", MIN_DISTANCE_M)
    with pytest.raises(CandidatePairsFailed):
        rig.port.pairs_in(tmp_path / "nowhere", MIN_DISTANCE_M)
