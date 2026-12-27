from typing import Protocol

from pricing_demo.domain.play_sets import PlaySet


class PlaySets(Protocol):
    def load(self, set_id: str) -> PlaySet:
        """The Play set of that id. Raises `PlaySetNotFound` for an unknown id and
        `PlaySetRefused` for a malformed set."""
        ...
