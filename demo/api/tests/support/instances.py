"""Instance versions for the tests that insert runs: a run's subject is a foreign key now."""

from collections.abc import Iterable

from sqlalchemy import Engine
from sqlalchemy.dialects.postgresql import insert

from pricing_demo.domain.city_instances import (
    InstanceParameters,
    InstanceVersion,
    parameters_from_defaults,
)
from pricing_demo.domain.runs import Run, RunKind
from pricing_demo.infrastructure.fakes.city_datasets import fake_city_dataset
from pricing_demo.infrastructure.fakes.package_fingerprints import FAKE_FINGERPRINT
from pricing_demo.infrastructure.persistence.city_datasets import PostgresCityDatasets
from pricing_demo.infrastructure.persistence.city_instances import version_values
from pricing_demo.infrastructure.persistence.run_repository import PostgresRunRepository
from pricing_demo.infrastructure.persistence.tables import city_instances, instance_versions
from tests.support.runs import T0

SEED_DATASET_ID = "seed-dataset"


def seed_parameters() -> InstanceParameters:
    dataset = fake_city_dataset(SEED_DATASET_ID, T0)
    return parameters_from_defaults(FAKE_FINGERPRINT.defaults, dataset.preset)


def ensure_instance_versions(engine: Engine, ids: Iterable[str]) -> None:
    """Insert the data set, the instances and the sealed versions the ids name (`a.v1` is
    version 1 of instance `a`). What exists is left as it is."""
    datasets = PostgresCityDatasets(engine)
    dataset = fake_city_dataset(SEED_DATASET_ID, T0)
    if datasets.get(SEED_DATASET_ID) is None:
        datasets.add(dataset)
    version_ids = set(ids)
    with engine.begin() as connection:
        for version in sorted(version_ids):
            instance_id, number = version.rsplit(".v", 1)
            connection.execute(
                insert(city_instances)
                .values(
                    id=instance_id,
                    name=instance_id,
                    dataset_id=SEED_DATASET_ID,
                    next_number=100,
                    created_at=T0,
                )
                .on_conflict_do_nothing()
            )
            sealed = InstanceVersion(
                version, instance_id, int(number), None, "sealed", seed_parameters(), T0, T0
            )
            connection.execute(
                insert(instance_versions).values(version_values(sealed)).on_conflict_do_nothing()
            )


class SeedingRunRepository(PostgresRunRepository):
    """The PostgreSQL run repository that first inserts the versions (and slots) a run names."""

    def __init__(self, engine: Engine) -> None:
        super().__init__(engine)
        self._seed_engine = engine

    def add(self, run: Run) -> None:
        versions = [run.subject.id] if run.kind is RunKind.BUILD else []
        ensure_instance_versions(self._seed_engine, versions)
        if run.kind is not RunKind.BUILD:
            # A pricing run names a pricing version (`{instance version}.{letter}`) and its
            # slot: the foreign keys need the rows.
            from tests.support.pricing_versions import ensure_pricing_version

            ensure_pricing_version(self._seed_engine, run.subject.id)
        super().add(run)
