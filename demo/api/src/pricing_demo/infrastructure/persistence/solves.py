from collections.abc import Mapping, Sequence
from datetime import datetime
from typing import Any

from sqlalchemy import Engine, null, select
from sqlalchemy.dialects.postgresql import insert

from pricing_demo.application.ports.artifacts import Artifact
from pricing_demo.application.ports.solves import (
    SlotPricedInputs,
    SolveRecord,
    SolveRef,
    StoredResultSummary,
)
from pricing_demo.domain.derived_result import ResultNumbers
from pricing_demo.domain.slot_states import SlotSimulation
from pricing_demo.domain.solves import Solve, SolveProvenance, SolveQuality, SolveRow
from pricing_demo.domain.tipping_prices import TippingPrice
from pricing_demo.infrastructure.persistence.artifacts import PostgresArtifacts
from pricing_demo.infrastructure.persistence.tables import (
    artifacts,
    option_tipping_prices,
    pricing_version_simulations,
    result_summaries,
    solve_ods,
    solve_rows,
    solves,
)

BATCH_SIZE = 1000

_QUALITY = (
    "solver_status",
    "solver_status_name",
    "objective_value",
    "gap_pct",
    "solution_time_s",
    "sol_count",
    "time_limit_reached",
)
_PROVENANCE = (
    "gurobi_version",
    "licence_kind",
    "solver_parameters",
    "package_fingerprint",
    "demonstrator_version",
    "dependency_lock_sha256",
    "platform",
)


def _record(row: Any) -> SolveRecord:
    return SolveRecord(
        row.input_key,
        SolveQuality(**{name: getattr(row, name) for name in _QUALITY}),
        SolveProvenance(**{name: getattr(row, name) for name in _PROVENANCE}),
        row.created_at,
    )


def _solve_row(row: Any) -> SolveRow:
    return SolveRow(
        row.arc_id,
        row.origin_hub,
        row.destination_hub,
        row.type,
        row.nu,
        row.flow,
        row.bike_price,
        row.total_price,
        row.z_value,
        row.relaxation_difference,
    )


class PostgresSolves:
    """The solves. A solve is stored in one transaction: its artefact, its rows and the
    version's `solves` row, or none of them."""

    def __init__(self, engine: Engine) -> None:
        self._engine = engine

    def is_stored(self, key: str) -> bool:
        query = select(artifacts.c.input_key).where(
            artifacts.c.input_key == key, artifacts.c.step == "pricing_model"
        )
        with self._engine.connect() as connection:
            return connection.execute(query).scalar() is not None

    def store(
        self,
        artifact: Artifact,
        solve: Solve,
        pricing_version_id: str,
        slot_id: str,
        created_at: datetime,
        summary: StoredResultSummary | None = None,
        tipping_prices: Sequence[TippingPrice] = (),
    ) -> None:
        key = artifact.input_key
        with self._engine.begin() as connection:
            PostgresArtifacts.add_in(connection, artifact)
            # Another run that solved the same key first stored the rows: they are the
            # solve's (the same key names the same content).
            stored = connection.execute(
                select(solve_rows.c.arc_id).where(solve_rows.c.solve_key == key).limit(1)
            ).scalar()
            if stored is None:
                self._insert_all(
                    connection,
                    solve_rows,
                    [
                        {
                            "solve_key": key,
                            "arc_id": row.arc_id,
                            "origin_hub": row.origin_hub,
                            "destination_hub": row.destination_hub,
                            "type": row.type,
                            "nu": row.nu,
                            "flow": row.flow,
                            "bike_price": row.bike_price,
                            "total_price": row.total_price,
                            "z_value": row.z_value,
                            "relaxation_difference": row.relaxation_difference,
                        }
                        for row in solve.rows
                    ],
                )
                self._insert_all(
                    connection,
                    solve_ods,
                    [
                        {
                            "solve_key": key,
                            "origin_hub": item.origin_hub,
                            "destination_hub": item.destination_hub,
                            "gamma": item.gamma,
                        }
                        for item in solve.ods
                    ],
                )
            if summary is not None:
                self._insert_summary(connection, summary)
            if tipping_prices and not self._has_tipping_prices(connection, key):
                # Two runs that bring the same stored solve up to date both see none: the
                # second's identical rows are skipped, its solve link still stored.
                self._insert_all(
                    connection,
                    option_tipping_prices,
                    [
                        {
                            "solve_key": key,
                            "origin_hub": item.origin_hub,
                            "destination_hub": item.destination_hub,
                            "arc_id": item.arc_id,
                            "tipping_price_chf": item.tipping_price_chf,
                            "best_other": item.best_other,
                            "rule_id": item.rule_id,
                        }
                        for item in tipping_prices
                    ],
                )
            self._upsert_version_row(
                connection,
                pricing_version_id,
                slot_id,
                SolveRecord(key, solve.quality, solve.provenance, created_at),
            )

    def tipping_prices_of(self, key: str) -> tuple[TippingPrice, ...]:
        table = option_tipping_prices.c
        query = (
            select(option_tipping_prices)
            .where(table.solve_key == key)
            .order_by(table.origin_hub, table.destination_hub, table.arc_id)
        )
        with self._engine.connect() as connection:
            return tuple(
                TippingPrice(
                    row.origin_hub,
                    row.destination_hub,
                    row.arc_id,
                    row.tipping_price_chf,
                    row.best_other,
                    row.rule_id,
                )
                for row in connection.execute(query)
            )

    def has_tipping_prices(self, key: str) -> bool:
        with self._engine.connect() as connection:
            return self._has_tipping_prices(connection, key)

    @staticmethod
    def _has_tipping_prices(connection: Any, key: str) -> bool:
        query = (
            select(option_tipping_prices.c.arc_id)
            .where(option_tipping_prices.c.solve_key == key)
            .limit(1)
        )
        return connection.execute(query).scalar() is not None

    def store_summary(self, summary: StoredResultSummary) -> None:
        with self._engine.begin() as connection:
            self._insert_summary(connection, summary)

    def summary_of(self, key: str, derivation_version: int) -> StoredResultSummary | None:
        query = select(result_summaries).where(
            result_summaries.c.solve_key == key,
            result_summaries.c.derivation_version == derivation_version,
        )
        with self._engine.connect() as connection:
            row = connection.execute(query).first()
        if row is None:
            return None
        return StoredResultSummary(
            row.solve_key,
            row.derivation_version,
            ResultNumbers.from_record(row.numbers),
            row.package_summary,
            row.created_at,
        )

    def package_summary_of(self, key: str) -> Mapping[str, object] | None:
        query = (
            select(result_summaries.c.package_summary)
            .where(
                result_summaries.c.solve_key == key,
                result_summaries.c.package_summary.is_not(None),
            )
            .order_by(result_summaries.c.derivation_version)
            .limit(1)
        )
        with self._engine.connect() as connection:
            found: Mapping[str, object] | None = connection.execute(query).scalar()
        return found

    def link_stored(
        self, key: str, pricing_version_id: str, slot_id: str, created_at: datetime
    ) -> None:
        with self._engine.begin() as connection:
            source = connection.execute(
                select(solves).where(solves.c.input_key == key).limit(1)
            ).first()
            if source is None:
                raise KeyError(key)
            record = _record(source)
            self._upsert_version_row(
                connection,
                pricing_version_id,
                slot_id,
                SolveRecord(key, record.quality, record.provenance, created_at),
            )

    def rows(self, key: str) -> list[SolveRow]:
        query = (
            select(solve_rows).where(solve_rows.c.solve_key == key).order_by(solve_rows.c.arc_id)
        )
        with self._engine.connect() as connection:
            return [_solve_row(row) for row in connection.execute(query)]

    def solve_key_of(self, pricing_version_id: str, slot_id: str) -> str | None:
        record = self.solve_of(pricing_version_id, slot_id)
        return None if record is None else record.key

    def solve_of(self, pricing_version_id: str, slot_id: str) -> SolveRecord | None:
        query = select(solves).where(
            solves.c.pricing_version_id == pricing_version_id, solves.c.slot_id == slot_id
        )
        with self._engine.connect() as connection:
            row = connection.execute(query).first()
        return None if row is None else _record(row)

    def priced_inputs_of(self, pricing_version_id: str) -> Mapping[str, SlotPricedInputs]:
        """Two statements: the version's solves, then its simulation links."""
        links = pricing_version_simulations.c
        with self._engine.connect() as connection:
            solved = {
                slot_id: count > 0
                for slot_id, count in connection.execute(
                    select(solves.c.slot_id, solves.c.sol_count).where(
                        solves.c.pricing_version_id == pricing_version_id
                    )
                )
            }
            if not solved:
                return {}
            simulated: dict[str, list[SlotSimulation]] = {}
            for slot_id, scheme, rule_id, rule_version in connection.execute(
                select(links.slot_id, links.price_scheme, links.rule_id, links.rule_version)
                .where(links.pricing_version_id == pricing_version_id)
                .order_by(links.slot_id, links.price_scheme, links.rule_id, links.rule_version)
            ):
                simulated.setdefault(slot_id, []).append(
                    SlotSimulation(scheme, rule_id, rule_version)
                )
        return {
            slot_id: SlotPricedInputs(has_solution, tuple(simulated.get(slot_id, ())))
            for slot_id, has_solution in solved.items()
        }

    def pair_rows_by_slot(
        self, pricing_version_id: str, origin_hub: str, destination_hub: str
    ) -> Mapping[str, list[SolveRow]]:
        """One statement: the version's solves joined to their rows of the pair."""
        query = (
            select(solves.c.slot_id, solve_rows)
            .join(solve_rows, solve_rows.c.solve_key == solves.c.input_key)
            .where(
                solves.c.pricing_version_id == pricing_version_id,
                solve_rows.c.origin_hub == origin_hub,
                solve_rows.c.destination_hub == destination_hub,
            )
            .order_by(solves.c.slot_id, solve_rows.c.arc_id)
        )
        found: dict[str, list[SolveRow]] = {}
        with self._engine.connect() as connection:
            for row in connection.execute(query):
                found.setdefault(row.slot_id, []).append(_solve_row(row))
        return found

    def find(self, solve_id: str) -> SolveRef | None:
        query = select(solves.c.pricing_version_id, solves.c.slot_id, solves.c.input_key).where(
            solves.c.id == solve_id
        )
        with self._engine.connect() as connection:
            row = connection.execute(query).first()
        return None if row is None else SolveRef(solve_id, row[0], row[1], row[2])

    @staticmethod
    def _insert_summary(connection: Any, summary: StoredResultSummary) -> None:
        connection.execute(
            insert(result_summaries)
            .values(
                solve_key=summary.solve_key,
                derivation_version=summary.derivation_version,
                numbers=summary.numbers.record(),
                # SQL null, not the JSON null a Python None would be stored as.
                package_summary=summary.package_summary
                if summary.package_summary is not None
                else null(),
                objective_residual=summary.numbers.objective_residual,
                created_at=summary.created_at,
            )
            .on_conflict_do_nothing(constraint="pk_result_summaries")
        )

    @staticmethod
    def _insert_all(connection: Any, table: Any, values: list[dict[str, Any]]) -> None:
        statement = insert(table)
        if table is option_tipping_prices:
            statement = statement.on_conflict_do_nothing(constraint="pk_option_tipping_prices")
        for start in range(0, len(values), BATCH_SIZE):
            connection.execute(statement, values[start : start + BATCH_SIZE])

    @staticmethod
    def _upsert_version_row(
        connection: Any, pricing_version_id: str, slot_id: str, record: SolveRecord
    ) -> None:
        # A solve's id is its slot's.
        values = {
            "id": slot_id,
            "pricing_version_id": pricing_version_id,
            "slot_id": slot_id,
            "input_key": record.key,
            **{name: getattr(record.quality, name) for name in _QUALITY},
            **{
                name: dict(getattr(record.provenance, name))
                if name == "solver_parameters"
                else getattr(record.provenance, name)
                for name in _PROVENANCE
            },
            "created_at": record.created_at,
        }
        statement = insert(solves).values(values)
        connection.execute(
            statement.on_conflict_do_update(
                constraint="uq_solves_pricing_version_id",
                set_={name: statement.excluded[name] for name in values if name != "id"},
            )
        )
