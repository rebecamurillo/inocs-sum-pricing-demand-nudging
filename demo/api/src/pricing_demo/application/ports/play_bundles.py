from collections.abc import Mapping
from typing import Protocol

from pricing_demo.domain.play_bundle import BundleIndex, PlayBundle
from pricing_demo.domain.play_bundle_size import FileSize


class PlayBundles(Protocol):
    """What `play-export` reads of a `play-data` call and where it writes the bundles."""

    def read_runs_report(self, set_id: str) -> Mapping[str, object] | None:
        """The set's `runs.json` document as `play-data` wrote it; None when there is none.
        A file that is not a JSON object reads as an empty mapping."""
        ...

    def write_bundle(self, bundle: PlayBundle) -> str:
        """Write the bundle's `manifest.json`, `city.json`, `days.json` and one
        `day-{id}.json` per day into its folder `{bundle_id}/`, all at once (a folder of the
        same id is replaced: same content by construction); returns the folder's path."""
        ...

    def file_sizes(self, bundle_id: str) -> Mapping[str, FileSize]:
        """Each file of the written bundle's folder by name, with its size as written and at
        gzip level 6."""
        ...

    def read_index(self) -> BundleIndex | None:
        """`index.json` beside the bundles; None when there is none."""
        ...

    def write_index(self, index: BundleIndex) -> None: ...
