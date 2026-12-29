import hashlib
import json
from collections.abc import Mapping

from pricing_demo.domain.play_sets import PlaySet, PlaySetNotFound, play_set_from_mapping


class InMemoryPlaySets:
    """Play sets held as already-parsed documents, checked like the files are."""

    def __init__(self, documents: Mapping[str, Mapping[str, object]]) -> None:
        self._documents = dict(documents)

    def load(self, set_id: str) -> PlaySet:
        if set_id not in self._documents:
            raise PlaySetNotFound(set_id)
        return play_set_from_mapping(self._documents[set_id], set_id)

    def file_sha256(self, set_id: str) -> str:
        """The sha256 of the canonical JSON of the document: there is no file."""
        if set_id not in self._documents:
            raise PlaySetNotFound(set_id)
        canonical = json.dumps(
            self._documents[set_id], sort_keys=True, separators=(",", ":"), default=str
        )
        return hashlib.sha256(canonical.encode("utf-8")).hexdigest()
