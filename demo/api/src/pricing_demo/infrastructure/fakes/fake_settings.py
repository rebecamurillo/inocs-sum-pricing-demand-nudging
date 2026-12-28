from collections.abc import Mapping

from pricing_demo.domain.system_status import PROBED_COMPONENTS


def default_settings() -> dict[str, object]:
    return {
        "components": {
            name.value: {"state": "available", "reason": None} for name in PROBED_COMPONENTS
        }
    }


def trip_planner_queries_of(settings: Mapping[str, object]) -> list[Mapping[str, object]]:
    found = settings.get("trip_planner_queries")
    return [item for item in found if isinstance(item, dict)] if isinstance(found, list) else []


class InMemoryFakeSettings:
    """The `fake_settings` row in a dict; passes the same contract suite as the PostgreSQL one."""

    def __init__(self) -> None:
        self._settings: dict[str, object] = {}

    def read(self) -> Mapping[str, object]:
        return self._settings

    def set_component(self, name: str, state: str, reason: str | None) -> None:
        components = dict(self._settings.get("components") or {})  # type: ignore[call-overload]
        components[name] = {"state": state, "reason": reason}
        self._settings = {**self._settings, "components": components}

    def set_pricing_model(self, value: Mapping[str, object] | None) -> None:
        """Set what the fake pricing model does (`fail_at`, `hold_at`, `routes_pace_ms`), the
        traveller simulation rule the worker uses (`simulation_rule`: `version`,
        `price_weight`, `time_weight`) and whether the fake city's bike + PT options return
        their bike (`bikes_returned`: true gives each option -1 at a station of its origin hub
        and +1 at one of its destination hub, as the package's deltas do; false or absent, -1
        at one station only); None returns it to its defaults: no failure, no hold, no pace,
        `balanced-score` version 1 with equal weights, bikes not returned."""
        settings = {key: item for key, item in self._settings.items() if key != "pricing_model"}
        if value is not None:
            settings["pricing_model"] = dict(value)
        self._settings = settings

    def set_trip_planner_graph(self, value: Mapping[str, str]) -> None:
        """Set what the fake graph fingerprints report: `bike_feed` (`frozen`, `live`) and
        `timetable` (`matching`, `other`)."""
        self._settings = {**self._settings, "trip_planner_graph": dict(value)}

    def release_run(self, run_id: str) -> None:
        released = list(self._settings.get("released_runs") or [])  # type: ignore[call-overload]
        if run_id not in released:
            released.append(run_id)
        self._settings = {**self._settings, "released_runs": released}

    def record_trip_planner_query(self, query: Mapping[str, object]) -> None:
        """Append a query the fake trip planner was asked (`slot`, `date`, `time`,
        `arrive_by`); the list is emptied with the rest by `write_defaults`."""
        queries = list(self._settings.get("trip_planner_queries") or [])  # type: ignore[call-overload]
        self._settings = {**self._settings, "trip_planner_queries": [*queries, dict(query)]}

    def trip_planner_queries(self) -> list[Mapping[str, object]]:
        return trip_planner_queries_of(self._settings)

    def write_defaults(self) -> None:
        self._settings = default_settings()
