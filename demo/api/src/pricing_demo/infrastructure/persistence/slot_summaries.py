from collections.abc import Collection

from sqlalchemy import Connection, Engine, select
from sqlalchemy.dialects.postgresql import insert

from pricing_demo.domain.slot_summary import SlotSummary
from pricing_demo.infrastructure.persistence.tables import slot_summaries


def insert_slot_summary(connection: Connection, row: SlotSummary) -> None:
    """Inside the caller's transaction: insert the row, or leave the stored row of its key as
    it is. `PostgresSimulations.store` writes a step 5b's row through it, beside the links."""
    connection.execute(
        insert(slot_summaries)
        .values(
            slot_id=row.slot_id,
            derivation_version=row.derivation_version,
            rule_id=row.rule_id,
            rule_version=row.rule_version,
            numbers=row.record(),
            created_at=row.created_at,
        )
        .on_conflict_do_nothing(constraint="pk_slot_summaries")
    )


class PostgresSlotSummaries:
    def __init__(self, engine: Engine) -> None:
        self._engine = engine

    def put(self, row: SlotSummary) -> None:
        with self._engine.begin() as connection:
            insert_slot_summary(connection, row)

    def current(
        self, slot_ids: Collection[str], derivation_version: int, rule_id: str, rule_version: int
    ) -> dict[str, SlotSummary]:
        if not slot_ids:
            return {}
        table = slot_summaries
        query = select(table).where(
            table.c.slot_id.in_(list(slot_ids)),
            table.c.derivation_version == derivation_version,
            table.c.rule_id == rule_id,
            table.c.rule_version == rule_version,
        )
        with self._engine.connect() as connection:
            return {
                row.slot_id: SlotSummary.from_record(
                    row.slot_id,
                    row.derivation_version,
                    row.rule_id,
                    row.rule_version,
                    row.numbers,
                    row.created_at,
                )
                for row in connection.execute(query)
            }
