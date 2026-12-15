from collections.abc import Collection, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, Protocol

from pricing_demo.domain.runs import StepName


@dataclass(frozen=True)
class StoredFile:
    name: str
    sha256: str
    bytes: int


@dataclass(frozen=True)
class Artifact:
    """The outputs of one step, named by its input key. `path` is relative to the data
    directory."""

    input_key: str
    step: StepName
    inputs: Mapping[str, Any]
    files: tuple[StoredFile, ...]
    path: str
    package_fingerprint: str
    created_at: datetime
    # The run that produced it, and the counts that run's step reported (the ingestion adds to
    # them what only the stored files tell).
    run_id: str | None = None
    reported_counts: Mapping[str, Any] = field(default_factory=dict)


class Artifacts(Protocol):
    """The `artifacts` rows, the links of instance versions to them and the links of slots to
    the routes and travellers artefacts they used (`slot_steps`)."""

    def stored_keys(self, keys: Collection[str]) -> set[str]:
        """The keys among `keys` that have an artefact."""
        ...

    def get(self, key: str) -> Artifact | None: ...

    def add(self, artifact: Artifact) -> None:
        """Insert the artefact; one already stored under the key is left as it is."""
        ...

    def link(self, version_id: str, step: StepName, key: str) -> None:
        """Make `key` the artefact of the version's step (insert or replace)."""
        ...

    def links_of(self, version_id: str) -> Mapping[StepName, str]:
        """The key linked to each step of the version."""
        ...

    def unlink(self, version_id: str, steps: Collection[StepName]) -> None:
        """Remove the version's links of those steps; a step with no link is left as it is. The
        artefacts stay until nothing references them."""
        ...

    def link_slot(self, slot_id: str, step: StepName, key: str) -> None:
        """Make `key` the artefact of the slot's step, `routes` or `travellers_and_bikes`
        (insert or replace)."""
        ...

    def links_of_slot(self, slot_id: str) -> Mapping[StepName, str]:
        """The key linked to each step of the slot; empty for a slot with none."""
        ...

    def links_of_slots(self, slot_ids: Collection[str], step: StepName) -> Mapping[str, str]:
        """By slot id, the key each named slot links for `step`; a slot without one is absent.
        One read, whatever the slot count."""
        ...

    def unreferenced(self) -> Sequence[Artifact]:
        """The artefacts no instance version, slot or solve links to any more."""
        ...

    def remove(self, key: str) -> bool:
        """Remove the artefact and its read-model rows in one transaction, unless a version or
        a slot links to it again meanwhile. True when it was removed."""
        ...
