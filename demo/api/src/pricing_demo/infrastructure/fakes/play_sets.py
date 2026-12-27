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
