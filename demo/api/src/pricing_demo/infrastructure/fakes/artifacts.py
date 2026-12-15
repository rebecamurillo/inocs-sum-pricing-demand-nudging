import threading
from collections.abc import Collection, Mapping, Sequence
from typing import TYPE_CHECKING

from pricing_demo.application.ports.artifacts import Artifact
from pricing_demo.domain.runs import StepName
from pricing_demo.infrastructure.fakes.read_model import InMemoryReadModel

if TYPE_CHECKING:
    from pricing_demo.infrastructure.fakes.solves import InMemorySolves


class InMemoryArtifacts:
    """The artefacts and the links in dicts; passes the same contract suite as PostgreSQL.

    One lock guards both: the worker's executor runs in a thread of its own.
    """

    def __init__(self, read_model: InMemoryReadModel | None = None) -> None:
        self._read_model = read_model
        self._artifacts: dict[str, Artifact] = {}
        self._links: dict[tuple[str, StepName], str] = {}
        self._slot_links: dict[tuple[str, StepName], str] = {}
        self._lock = threading.Lock()
        self._solves: InMemorySolves | None = None

    def attach_solves(self, solves: "InMemorySolves") -> None:
        """The solves whose keys count as referenced, and whose rows go with an artefact."""
        self._solves = solves

    def _referenced(self) -> set[str]:
        solved = self._solves.referenced_keys() if self._solves is not None else set()
        return {*self._links.values(), *self._slot_links.values(), *solved}

    def stored_keys(self, keys: Collection[str]) -> set[str]:
        with self._lock:
            return {key for key in keys if key in self._artifacts}

    def get(self, key: str) -> Artifact | None:
        with self._lock:
            return self._artifacts.get(key)

    def add(self, artifact: Artifact) -> None:
        with self._lock:
            self._artifacts.setdefault(artifact.input_key, artifact)

    def link(self, version_id: str, step: StepName, key: str) -> None:
        with self._lock:
            if key not in self._artifacts:
                raise KeyError(key)
            self._links[(version_id, step)] = key

    def links_of(self, version_id: str) -> Mapping[StepName, str]:
        with self._lock:
            return {
                step: key for (version, step), key in self._links.items() if version == version_id
            }

    def unlink(self, version_id: str, steps: Collection[StepName]) -> None:
        with self._lock:
            for step in steps:
                self._links.pop((version_id, step), None)

    def link_slot(self, slot_id: str, step: StepName, key: str) -> None:
        with self._lock:
            if key not in self._artifacts:
                raise KeyError(key)
            self._slot_links[(slot_id, step)] = key

    def links_of_slot(self, slot_id: str) -> Mapping[StepName, str]:
        with self._lock:
            return {step: key for (slot, step), key in self._slot_links.items() if slot == slot_id}

    def links_of_slots(self, slot_ids: Collection[str], step: StepName) -> Mapping[str, str]:
        with self._lock:
            return {
                slot: key
                for (slot, linked), key in self._slot_links.items()
                if slot in slot_ids and linked == step
            }

    def drop_slot_links(self, slot_ids: Collection[str]) -> None:
        """What a deletion of pricing versions does to the `slot_steps` rows of their slots."""
        with self._lock:
            for link in [link for link in self._slot_links if link[0] in slot_ids]:
                del self._slot_links[link]

    def drop_links(self, version_id: str) -> None:
        """What a deletion of the version does to its links."""
        with self._lock:
            for link in [link for link in self._links if link[0] == version_id]:
                del self._links[link]

    def unreferenced(self) -> Sequence[Artifact]:
        with self._lock:
            linked = self._referenced()
            return [a for key, a in sorted(self._artifacts.items()) if key not in linked]

    def remove(self, key: str) -> bool:
        with self._lock:
            if key not in self._artifacts or key in self._referenced():
                return False
            del self._artifacts[key]
        if self._read_model is not None:
            self._read_model.drop(key)
        if self._solves is not None:
            self._solves.drop_key(key)
        return True

    def clear(self) -> None:
        with self._lock:
            self._artifacts.clear()
            self._links.clear()
            self._slot_links.clear()
