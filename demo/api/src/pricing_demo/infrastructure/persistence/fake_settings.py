import json
from collections.abc import Mapping
from typing import Any

from sqlalchemy import Engine, case, func, select, text
from sqlalchemy.dialects.postgresql import insert

from pricing_demo.infrastructure.fakes.fake_settings import (
    default_settings,
    trip_planner_queries_of,
)
from pricing_demo.infrastructure.persistence.tables import fake_settings

QUERIES_KEY = "trip_planner_queries"


class PostgresFakeSettings:
    """The one `fake_settings` row. Built only by the composition roots' fake branch."""

    def __init__(self, engine: Engine) -> None:
        self._engine = engine

    def read(self) -> Mapping[str, object]:
        with self._engine.connect() as connection:
            row = connection.execute(select(fake_settings.c.settings)).scalar()
        return row or {}

    def set_component(self, name: str, state: str, reason: str | None) -> None:
        current: dict[str, Any] = dict(self.read())
        components = dict(current.get("components") or {})
        components[name] = {"state": state, "reason": reason}
        self._write({**current, "components": components})

    def set_pricing_model(self, value: Mapping[str, object] | None) -> None:
        current = {key: item for key, item in self.read().items() if key != "pricing_model"}
        if value is not None:
            current["pricing_model"] = dict(value)
        self._write(current)

    def set_trip_planner_graph(self, value: Mapping[str, str]) -> None:
        self._write({**self.read(), "trip_planner_graph": dict(value)})

    def release_run(self, run_id: str) -> None:
        current: dict[str, Any] = dict(self.read())
        released = list(current.get("released_runs") or [])
        if run_id not in released:
            released.append(run_id)
        self._write({**current, "released_runs": released})

    def record_trip_planner_query(self, query: Mapping[str, object]) -> None:
        """Append a query the fake trip planner was asked, in one statement: the API may write
        the row (a release, a setting) meanwhile."""
        statement = text(
            "UPDATE fake_settings SET settings = jsonb_set(settings, '{trip_planner_queries}', "
            "coalesce(settings->'trip_planner_queries', '[]'::jsonb) || CAST(:entry AS jsonb))"
        )
        with self._engine.begin() as connection:
            connection.execute(statement, {"entry": json.dumps([dict(query)])})

    def trip_planner_queries(self) -> list[Mapping[str, object]]:
        return trip_planner_queries_of(self.read())

    def write_defaults(self) -> None:
        self._write(default_settings(), keep_queries=False)

    def _write(self, settings: Mapping[str, object], *, keep_queries: bool = True) -> None:
        statement = insert(fake_settings).values(id=1, settings=dict(settings))
        written: Any = statement.excluded.settings
        if keep_queries:
            # The worker appends its queries in its own statement while the API reads the row
            # and writes it back: the queries are the row's at the write, not the ones read.
            stored = fake_settings.c.settings[QUERIES_KEY]
            written = case(
                (
                    stored.is_not(None),
                    written.op("||")(func.jsonb_build_object(QUERIES_KEY, stored)),
                ),
                else_=written.op("-")(QUERIES_KEY),
            )
        statement = statement.on_conflict_do_update(
            index_elements=["id"], set_={"settings": written}
        )
        with self._engine.begin() as connection:
            connection.execute(statement)
