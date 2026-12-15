from collections.abc import Mapping
from pathlib import Path

from pricing_demo.domain.trip_planner_graph import GraphFingerprint, router_config
from pricing_demo.infrastructure.fakes.component_probe import FakeSettingsSource
from pricing_demo.infrastructure.trip_planner.graph_fingerprints import FileGraphFingerprints

# What the fake worker reports when no graph was built in the folder, so a fake build always
# has a manifest and every routes key exists.
FAKE_GRAPH_MANIFEST: dict[str, object] = {
    "otp_image": "fake/opentripplanner:0",
    "dataset_id": "fake",
    "gtfs_sha256": "0" * 64,
    "osm_file": "fake.osm.pbf",
    "osm_sha256": "0" * 64,
    "build_config": {"transitServiceStart": "2024-12-15", "transitServiceEnd": "2025-12-13"},
    "router_config": router_config(),
    "gbfs_feed_sha256": "0" * 64,
}
FAKE_GRAPH_SHA256 = "0" * 64
# The timetable hash of the manifest under `timetable: other`: no data set has it.
OTHER_GTFS_SHA256 = "f" * 64
# The router config under `bike_feed: live`: the rental updater reads a feed on the internet.
LIVE_ROUTER_CONFIG: dict[str, object] = {
    "updaters": [
        {
            "type": "vehicle-rental",
            "sourceType": "gbfs",
            "url": "https://stables.donkey.bike/api/public/gbfs/2/donkey_ge/gbfs.json",
            "frequency": "1m",
        }
    ]
}


class FakeGraphFingerprints(FileGraphFingerprints):
    """The graph folder's manifest when there is one, else a fixed fake manifest; then, from
    the fake settings' `trip_planner_graph` (absent: `frozen` and `matching`), a live bike feed
    or another timetable."""

    def __init__(self, path: Path, *, settings: FakeSettingsSource | None = None) -> None:
        super().__init__(path)
        self._settings = settings

    def read(self) -> GraphFingerprint:
        found = super().read()
        base, graph_sha256 = (
            (FAKE_GRAPH_MANIFEST, FAKE_GRAPH_SHA256)
            if found.manifest is None
            else (found.manifest, found.graph_sha256)
        )
        graph = self._graph_settings()
        changes: dict[str, object] = {}
        if graph.get("bike_feed") == "live":
            changes["router_config"] = LIVE_ROUTER_CONFIG
        if graph.get("timetable") == "other":
            changes["gtfs_sha256"] = OTHER_GTFS_SHA256
        # A copy: the fixed manifest itself never changes.
        manifest = {**base, **changes} if changes else base
        return GraphFingerprint(manifest, graph_sha256)

    def _graph_settings(self) -> Mapping[str, object]:
        if self._settings is None:
            return {}
        graph = self._settings.read().get("trip_planner_graph")
        return graph if isinstance(graph, Mapping) else {}
