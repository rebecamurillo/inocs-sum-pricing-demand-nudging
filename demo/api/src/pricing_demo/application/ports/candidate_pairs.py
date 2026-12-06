from pathlib import Path
from typing import Protocol


class CandidatePairs(Protocol):
    """The hub pairs of a build: the package's own ordered permutation of the hubs, kept when
    the two hubs are at least the minimum distance apart (`generate_od_pairs`)."""

    def pairs(self, hubs_input_key: str, min_distance_m: float) -> list[tuple[str, str]]:
        """The pairs of the hubs artefact stored under `hubs_input_key`, as
        `(origin hub id, destination hub id)` in the package's order."""
        ...

    def pairs_in(self, hubs_folder: Path, min_distance_m: float) -> list[tuple[str, str]]:
        """The same for a folder holding a `hubs.geojson` that is not a stored artefact (the
        rebuilt hubs of `verify-build`)."""
        ...
