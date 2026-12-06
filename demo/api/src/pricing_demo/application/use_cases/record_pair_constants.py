import logging

from pricing_demo.application.ports.artifacts import Artifacts
from pricing_demo.application.ports.candidate_pairs import CandidatePairs
from pricing_demo.application.ports.city_instances import CityInstances
from pricing_demo.application.ports.pair_constants import PairConstantsStore
from pricing_demo.domain.city_instances import InstanceVersionNotFound
from pricing_demo.domain.pair_constants import BASELINE_RULE_ID, draw_pair_constants
from pricing_demo.domain.runs import StepName

logger = logging.getLogger(__name__)


class RecordPairConstants:
    """Draws and stores the constants of each candidate hub pair of a built instance version
    (rule `baseline-per-pair v1`), once: a version that has rows is left as it is."""

    def __init__(
        self,
        instances: CityInstances,
        artifacts: Artifacts,
        pairs: CandidatePairs,
        store: PairConstantsStore,
    ) -> None:
        self._instances = instances
        self._artifacts = artifacts
        self._pairs = pairs
        self._store = store

    def execute(self, version_id: str) -> None:
        if self._store.has(version_id):
            return
        version = self._instances.get_version(version_id)
        if version is None:
            raise InstanceVersionNotFound(version_id)
        hubs_key = self._artifacts.links_of(version_id).get(StepName.HUBS)
        if hubs_key is None:
            logger.warning("Instance version %s has no hubs: no pair constants", version_id)
            return
        values = version.parameters
        constants = draw_pair_constants(
            values.seed,
            self._pairs.pairs(hubs_key, values.min_od_distance_m),
            (values.min_demand, values.max_demand),
            (values.min_park_time_min, values.max_park_time_min),
        )
        self._store.add(version_id, constants, BASELINE_RULE_ID)
        logger.info("Instance version %s: %d pair constants stored", version_id, len(constants))

    def backfill(self) -> None:
        """Record the constants of every saved version whose hubs are built and that has none.
        A version that fails is logged with its id; the others are still recorded."""
        for item in self._instances.menu():
            for version in item.versions:
                if version.status != "sealed":
                    continue
                try:
                    if StepName.HUBS not in self._artifacts.links_of(version.id):
                        continue
                    self.execute(version.id)
                except Exception:
                    logger.exception(
                        "The pair constants of instance version %s could not be recorded",
                        version.id,
                    )
