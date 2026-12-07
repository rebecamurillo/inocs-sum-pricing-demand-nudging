from collections.abc import Collection, Mapping, Sequence
from typing import Any

from sqlalchemy import Connection, Engine, delete, exists, select
from sqlalchemy.dialects.postgresql import insert

from pricing_demo.application.ports.artifacts import Artifact, StoredFile
from pricing_demo.domain.runs import StepName
from pricing_demo.infrastructure.persistence.tables import (
    artifacts,
    instance_version_steps,
    slot_steps,
    solves,
)


def _artifact(row: Any) -> Artifact:
    return Artifact(
        input_key=row.input_key,
        step=StepName(row.step),
        inputs=row.inputs,
        files=tuple(StoredFile(item["name"], item["sha256"], item["bytes"]) for item in row.files),
        path=row.path,
        package_fingerprint=row.package_fingerprint,
        created_at=row.created_at,
        run_id=row.run_id,
        reported_counts=row.reported_counts,
    )


class PostgresArtifacts:
    def __init__(self, engine: Engine) -> None:
        self._engine = engine

    def stored_keys(self, keys: Collection[str]) -> set[str]:
        if not keys:
            return set()
        query = select(artifacts.c.input_key).where(artifacts.c.input_key.in_(list(keys)))
        with self._engine.connect() as connection:
            return set(connection.execute(query).scalars())

    def get(self, key: str) -> Artifact | None:
        with self._engine.connect() as connection:
            row = connection.execute(select(artifacts).where(artifacts.c.input_key == key)).first()
        return None if row is None else _artifact(row)

    def unreferenced(self) -> Sequence[Artifact]:
        query = select(artifacts).where(
            ~exists().where(instance_version_steps.c.input_key == artifacts.c.input_key),
            ~exists().where(slot_steps.c.input_key == artifacts.c.input_key),
            ~exists().where(solves.c.input_key == artifacts.c.input_key),
        )
        with self._engine.connect() as connection:
            return [
                _artifact(row) for row in connection.execute(query.order_by(artifacts.c.input_key))
            ]

    def remove(self, key: str) -> bool:
        with self._engine.begin() as connection:
            # The lock on the artefact orders this against a link that is being made.
            locked = connection.execute(
                select(artifacts.c.input_key).where(artifacts.c.input_key == key).with_for_update()
            ).scalar()
            if locked is None:
                return False
            linked = connection.execute(
                select(instance_version_steps.c.input_key)
                .where(instance_version_steps.c.input_key == key)
                .limit(1)
            ).scalar()
            if linked is not None:
                return False
            used = connection.execute(
                select(slot_steps.c.input_key).where(slot_steps.c.input_key == key).limit(1)
            ).scalar()
            if used is not None:
                return False
            solved = connection.execute(
                select(solves.c.input_key).where(solves.c.input_key == key).limit(1)
            ).scalar()
            if solved is not None:
                return False
            connection.execute(delete(artifacts).where(artifacts.c.input_key == key))
        return True

    def add(self, artifact: Artifact) -> None:
        with self._engine.begin() as connection:
            self.add_in(connection, artifact)

    @staticmethod
    def add_in(connection: Connection, artifact: Artifact) -> None:
        """`add` inside the caller's transaction."""
        statement = (
            insert(artifacts)
            .values(
                input_key=artifact.input_key,
                step=artifact.step.value,
                inputs=dict(artifact.inputs),
                files=[
                    {"name": item.name, "sha256": item.sha256, "bytes": item.bytes}
                    for item in artifact.files
                ],
                path=artifact.path,
                package_fingerprint=artifact.package_fingerprint,
                created_at=artifact.created_at,
                run_id=artifact.run_id,
                reported_counts=dict(artifact.reported_counts),
            )
            .on_conflict_do_nothing(index_elements=["input_key"])
        )
        connection.execute(statement)

    def link(self, version_id: str, step: StepName, key: str) -> None:
        statement = insert(instance_version_steps).values(
            instance_version_id=version_id, step=step.value, input_key=key
        )
        statement = statement.on_conflict_do_update(
            constraint="uq_instance_version_steps_instance_version_id",
            set_={"input_key": statement.excluded.input_key},
        )
        with self._engine.begin() as connection:
            connection.execute(statement)

    def links_of(self, version_id: str) -> Mapping[StepName, str]:
        query = select(instance_version_steps.c.step, instance_version_steps.c.input_key).where(
            instance_version_steps.c.instance_version_id == version_id
        )
        with self._engine.connect() as connection:
            return {StepName(step): key for step, key in connection.execute(query)}

    def unlink(self, version_id: str, steps: Collection[StepName]) -> None:
        if not steps:
            return
        with self._engine.begin() as connection:
            connection.execute(
                delete(instance_version_steps).where(
                    instance_version_steps.c.instance_version_id == version_id,
                    instance_version_steps.c.step.in_([step.value for step in steps]),
                )
            )

    def link_slot(self, slot_id: str, step: StepName, key: str) -> None:
        statement = insert(slot_steps).values(slot_id=slot_id, step=step.value, input_key=key)
        statement = statement.on_conflict_do_update(
            constraint="pk_slot_steps", set_={"input_key": statement.excluded.input_key}
        )
        with self._engine.begin() as connection:
            connection.execute(statement)

    def links_of_slots(self, slot_ids: Collection[str], step: StepName) -> Mapping[str, str]:
        if not slot_ids:
            return {}
        query = select(slot_steps.c.slot_id, slot_steps.c.input_key).where(
            slot_steps.c.slot_id.in_(list(slot_ids)), slot_steps.c.step == step.value
        )
        with self._engine.connect() as connection:
            return {str(row[0]): str(row[1]) for row in connection.execute(query)}

    def links_of_slot(self, slot_id: str) -> Mapping[StepName, str]:
        query = select(slot_steps.c.step, slot_steps.c.input_key).where(
            slot_steps.c.slot_id == slot_id
        )
        with self._engine.connect() as connection:
            return {StepName(step): key for step, key in connection.execute(query)}
