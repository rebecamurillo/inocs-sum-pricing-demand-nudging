"""The real `CandidatePairs`: the package's `generate_od_pairs` on a hubs file, run in a stage
child so that the worker process never imports the package."""

import json
import os
import tempfile
import threading
from pathlib import Path

from pricing_demo.application.ports.artifacts import Artifacts
from pricing_demo.infrastructure.pricing_model.stage_child import StageChild
from pricing_demo.infrastructure.pricing_model.stage_spec import CANDIDATE_PAIRS_FILE, StageSpec

HUBS_FILE = "hubs.geojson"


class CandidatePairsFailed(RuntimeError):
    """The child could not read the hub pairs; the message is its reason."""


class PackageCandidatePairs:
    def __init__(self, artifacts: Artifacts, data_dir: Path, child: StageChild) -> None:
        self._artifacts = artifacts
        # Absolute: the child runs in its own working directory.
        self._data_dir = data_dir.absolute()
        self._child = child

    def pairs(self, hubs_input_key: str, min_distance_m: float) -> list[tuple[str, str]]:
        artifact = self._artifacts.get(hubs_input_key)
        if artifact is None:
            raise CandidatePairsFailed(f"there is no hubs artefact {hubs_input_key}")
        return self.pairs_in(self._data_dir / artifact.path, min_distance_m)

    def pairs_in(self, hubs_folder: Path, min_distance_m: float) -> list[tuple[str, str]]:
        hubs = (hubs_folder / HUBS_FILE).absolute()
        with tempfile.TemporaryDirectory(prefix="candidate-pairs-") as working:
            spec = StageSpec(
                "candidate_pairs",
                working,
                os.getpid(),
                instance={"hubs_geojson": str(hubs), "min_distance_m": float(min_distance_m)},
            )
            outcome = self._child.run(spec, threading.Event())
            if outcome.failure_code is not None or outcome.stopped:
                raise CandidatePairsFailed(
                    outcome.failure_reason or "the candidate pairs child was stopped"
                )
            found = json.loads((Path(working) / CANDIDATE_PAIRS_FILE).read_text("utf-8"))
        return [(str(origin), str(destination)) for origin, destination in found]
