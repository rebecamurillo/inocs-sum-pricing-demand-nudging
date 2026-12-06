from collections.abc import Sequence

from sqlalchemy import Engine, func, select
from sqlalchemy.dialects import postgresql

from pricing_demo.domain.pair_constants import PairConstant
from pricing_demo.infrastructure.persistence.tables import pair_constants


class PostgresPairConstants:
    """The `pair_constants` rows; they go with their instance version (ON DELETE CASCADE)."""

    def __init__(self, engine: Engine) -> None:
        self._engine = engine

    def of_version(self, version_id: str) -> Sequence[PairConstant]:
        query = (
            select(
                pair_constants.c.origin_hub,
                pair_constants.c.destination_hub,
                pair_constants.c.baseline,
                pair_constants.c.parking_time_min,
            )
            .where(pair_constants.c.instance_version_id == version_id)
            .order_by(pair_constants.c.origin_hub, pair_constants.c.destination_hub)
        )
        with self._engine.connect() as connection:
            return [PairConstant(*row) for row in connection.execute(query)]

    def has(self, version_id: str) -> bool:
        query = select(
            select(pair_constants.c.instance_version_id)
            .where(pair_constants.c.instance_version_id == version_id)
            .exists()
        )
        with self._engine.connect() as connection:
            return bool(connection.execute(query).scalar_one())

    def add(self, version_id: str, constants: Sequence[PairConstant], rule_id: str) -> None:
        if not constants:
            return
        rows = [
            {
                "instance_version_id": version_id,
                "origin_hub": item.origin,
                "destination_hub": item.destination,
                "baseline": item.baseline,
                "parking_time_min": item.parking_time_min,
                "rule_id": rule_id,
            }
            for item in constants
        ]
        with self._engine.begin() as connection:
            connection.execute(postgresql.insert(pair_constants).on_conflict_do_nothing(), rows)

    def total_baseline(self, version_id: str) -> int | None:
        query = select(func.sum(pair_constants.c.baseline)).where(
            pair_constants.c.instance_version_id == version_id
        )
        with self._engine.connect() as connection:
            total = connection.execute(query).scalar_one()
        return None if total is None else int(total)
