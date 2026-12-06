from collections.abc import Mapping
from dataclasses import dataclass, replace
from pathlib import Path

from pricing_demo.application.build_planning import _dataset
from pricing_demo.application.errors import VersionNotBuilt
from pricing_demo.application.ports.artifact_files import ArtifactFiles
from pricing_demo.application.ports.artifacts import Artifacts
from pricing_demo.application.ports.candidate_pairs import CandidatePairs
from pricing_demo.application.ports.city_datasets import CityDatasets
from pricing_demo.application.ports.city_instances import CityInstances
from pricing_demo.application.ports.city_preparation import CityPreparation, PreparationRequest
from pricing_demo.application.ports.pair_constants import PairConstantsStore
from pricing_demo.application.ports.route_failures import RouteFailures
from pricing_demo.application.ports.scratch_builds import ScratchBuilds
from pricing_demo.application.ports.step_executor import StopSignal
from pricing_demo.domain.build_plan import (
    BUILD_STEPS,
    STEP_OUTPUTS,
    STEP_UPSTREAM,
    STEP_UPSTREAM_FILES,
)
from pricing_demo.domain.build_verification import (
    BuildComparison,
    BuildDescription,
    compare_builds,
    compare_pair_constants,
)
from pricing_demo.domain.city_instances import InstanceVersionNotFound
from pricing_demo.domain.pair_constants import draw_pair_constants
from pricing_demo.domain.run_recovery import STAGE_ERROR
from pricing_demo.domain.runs import StepName

STOPPED = "stopped"
STOPPED_REASON = "the rebuild was stopped"


@dataclass(frozen=True)
class VerifyResult:
    """The comparison, or the step that failed in the rebuild with its code and reason."""

    comparison: BuildComparison | None = None
    failure: tuple[StepName, str, str] | None = None


class VerifyBuild:
    """Rebuilds the build steps of a built version (area, hubs) in a scratch folder, with reuse
    off, and compares their files with the stored build, and the per-pair constants drawn from
    the rebuilt hubs with the stored ones. It writes no row: no artefact, link, read-model
    row, route failure, pair constant or run."""

    def __init__(
        self,
        instances: CityInstances,
        datasets: CityDatasets,
        artifacts: Artifacts,
        files: ArtifactFiles,
        route_failures: RouteFailures,
        preparation: CityPreparation,
        scratch: ScratchBuilds,
        pairs: CandidatePairs,
        constants: PairConstantsStore,
    ) -> None:
        self._instances = instances
        self._datasets = datasets
        self._artifacts = artifacts
        self._files = files
        self._route_failures = route_failures
        self._preparation = preparation
        self._scratch = scratch
        self._pairs = pairs
        self._constants = constants

    def execute(self, version_id: str, stop: StopSignal) -> VerifyResult:
        version = self._instances.get_version(version_id)
        if version is None:
            raise InstanceVersionNotFound(version_id)
        dataset = _dataset(version, self._instances, self._datasets)
        links = self._artifacts.links_of(version_id)
        if any(step not in links for step in BUILD_STEPS):
            raise VersionNotBuilt(version_id)
        stored = self._stored(links)
        root = self._scratch.create()
        folders: dict[StepName, Path] = {}
        hashes: dict[StepName, dict[str, str]] = {}
        try:
            for step in BUILD_STEPS:
                folder = self._scratch.step_dir(root, step)
                folders[step] = folder
                wanted = STEP_UPSTREAM_FILES[step]
                # Reuse is off: the upstream files are the rebuilt ones, never the stored ones.
                for upstream in STEP_UPSTREAM[step]:
                    names = [name for name in STEP_OUTPUTS[upstream] if name in wanted]
                    self._scratch.copy(folders[upstream], names, folder)
                request = PreparationRequest(
                    f"verify-{root.name}", step, folder, version.parameters, dataset, None
                )
                outcome = self._preparation.prepare(request, lambda done, total: None, stop)
                if outcome.stopped:
                    return VerifyResult(failure=(step, STOPPED, STOPPED_REASON))
                if outcome.failure_code is not None:
                    reason = outcome.failure_reason or ""
                    return VerifyResult(failure=(step, outcome.failure_code, reason))
                try:
                    hashes[step] = self._scratch.hashes(folder, STEP_OUTPUTS[step])
                except FileNotFoundError as error:
                    return VerifyResult(failure=(step, STAGE_ERROR, str(error)))
            # A build has no routes or instance file: its steps are compared by their files.
            rebuilt = BuildDescription(hashes)
            values = version.parameters
            try:
                candidate_pairs = self._pairs.pairs_in(
                    folders[StepName.HUBS], values.min_od_distance_m
                )
            except Exception as error:
                return VerifyResult(failure=(StepName.HUBS, STAGE_ERROR, str(error)))
            rebuilt_constants = draw_pair_constants(
                values.seed,
                candidate_pairs,
                (values.min_demand, values.max_demand),
                (values.min_park_time_min, values.max_park_time_min),
            )
            constants = compare_pair_constants(
                self._constants.of_version(version_id), rebuilt_constants
            )
            return VerifyResult(
                comparison=replace(
                    compare_builds(stored, rebuilt, BUILD_STEPS), constants=constants
                )
            )
        finally:
            self._scratch.remove(root)

    def _stored(self, links: Mapping[StepName, str]) -> BuildDescription:
        found = {step: self._artifacts.get(links[step]) for step in BUILD_STEPS}
        if any(artifact is None for artifact in found.values()):
            raise VersionNotBuilt("the version")  # pragma: no cover - a link has its artefact
        return BuildDescription(
            {
                step: {item.name: item.sha256 for item in artifact.files}
                for step, artifact in found.items()
                if artifact is not None
            }
        )
