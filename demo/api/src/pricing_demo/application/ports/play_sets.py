from typing import Protocol

from pricing_demo.domain.play_sets import PlaySet


class PlaySets(Protocol):
    def load(self, set_id: str) -> PlaySet:
        """The Play set of that id. Raises `PlaySetNotFound` for an unknown id and
        `PlaySetRefused` for a malformed set."""
        ...

    def file_sha256(self, set_id: str) -> str:
        """The sha256 (hex) of the set's file as it is stored, for the bundle's provenance.
        Raises `PlaySetNotFound` for an unknown id."""
        ...
