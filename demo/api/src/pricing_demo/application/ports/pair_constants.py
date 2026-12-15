from collections.abc import Sequence
from typing import Protocol

from pricing_demo.domain.pair_constants import PairConstant


class PairConstantsStore(Protocol):
    """The `pair_constants` rows of the instance versions."""

    def of_version(self, version_id: str) -> Sequence[PairConstant]:
        """The version's constants, by origin then destination hub."""
        ...

    def has(self, version_id: str) -> bool:
        """True when the version has at least one row."""
        ...

    def add(self, version_id: str, constants: Sequence[PairConstant], rule_id: str) -> None:
        """Write all the rows in one transaction; a row already stored for a pair is left as
        it is."""
        ...

    def total_baseline(self, version_id: str) -> int | None:
        """The sum of the version's baselines; None while it has no row."""
        ...
