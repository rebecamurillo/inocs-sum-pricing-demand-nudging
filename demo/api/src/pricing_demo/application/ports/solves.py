from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import Protocol

from pricing_demo.application.ports.artifacts import Artifact
from pricing_demo.domain.derived_result import ResultNumbers
from pricing_demo.domain.slot_states import SlotSimulation
from pricing_demo.domain.solves import Solve, SolveProvenance, SolveQuality, SolveRow
from pricing_demo.domain.tipping_prices import TippingPrice


@dataclass(frozen=True)
class SolveRecord:
    """A version's `solves` row: the artefact it points to, and the solve's quality and
    provenance."""

    key: str
    quality: SolveQuality
    provenance: SolveProvenance
    created_at: datetime


@dataclass(frozen=True)
class StoredResultSummary:
    """The numbers of a solve's result for one derivation version, with the package's own
    summary record as it was written."""

    solve_key: str
    derivation_version: int
    numbers: ResultNumbers
    package_summary: Mapping[str, object] | None
    created_at: datetime


@dataclass(frozen=True)
class SolveRef:
    """A version's `solves` row named by its id, `{pricing version}.{HHMM}, the id of its slot`."""

    solve_id: str
    pricing_version_id: str
    slot_id: str
    key: str


@dataclass(frozen=True)
class SlotPricedInputs:
    """What `is_priced` reads of one slot of a version: whether its solve has a solution, and
    the scheme and rule of each of its simulation links, by `(price_scheme, rule_id,
    rule_version)`."""

    has_solution: bool
    simulations: tuple[SlotSimulation, ...]


class Solves(Protocol):
    """The solves of the pricing model. A solve is named by the input key of its artefact; each
    pricing version has its own `solves` row for each slot, which points to that artefact."""

    def is_stored(self, key: str) -> bool:
        """True when an artefact of the `pricing_model` step with that key (and so its rows)
        is stored."""
        ...

    def store(
        self,
        artifact: Artifact,
        solve: Solve,
        pricing_version_id: str,
        slot_id: str,
        created_at: datetime,
        summary: StoredResultSummary | None = None,
        tipping_prices: Sequence[TippingPrice] = (),
    ) -> None:
        """In one transaction: the artefact when none has the key, its rows and hub-pair
        gammas when none are stored, the result summary when none is stored for its key and
        derivation version, the tipping prices of its offered options when none are stored
        for its key, and the version's `solves` row for the slot (replacing an earlier solve of
        the same version and slot). Nothing is stored when any part fails."""
        ...

    def tipping_prices_of(self, key: str) -> tuple[TippingPrice, ...]:
        """The solve's tipping prices (rule `tipping-price v1`), ordered by origin hub,
        destination hub and arc id."""
        ...

    def has_tipping_prices(self, key: str) -> bool:
        """True when the solve's tipping prices are stored."""
        ...

    def store_summary(self, summary: StoredResultSummary) -> None:
        """Add the summary unless one is stored for its key and derivation version."""
        ...

    def summary_of(self, key: str, derivation_version: int) -> StoredResultSummary | None: ...

    def package_summary_of(self, key: str) -> Mapping[str, object] | None:
        """The package's summary record kept with any derivation version of the key."""
        ...

    def link_stored(
        self, key: str, pricing_version_id: str, slot_id: str, created_at: datetime
    ) -> None:
        """Give the version its `solves` row for the slot, copying the quality and the
        provenance from a stored row of the same key. Raises `KeyError` when no row has it."""
        ...

    def rows(self, key: str) -> list[SolveRow]:
        """The rows of the solve, ordered by arc id."""
        ...

    def solve_key_of(self, pricing_version_id: str, slot_id: str) -> str | None:
        """The input key the version's solve of the slot points to."""
        ...

    def solve_of(self, pricing_version_id: str, slot_id: str) -> SolveRecord | None:
        """The version's `solves` row for the slot."""
        ...

    def priced_inputs_of(self, pricing_version_id: str) -> Mapping[str, SlotPricedInputs]:
        """For each slot of the version with a `solves` row, by slot id, what `is_priced`
        reads; a slot with no solve is absent. Two reads at most, whatever the slot count."""
        ...

    def pair_rows_by_slot(
        self, pricing_version_id: str, origin_hub: str, destination_hub: str
    ) -> Mapping[str, list[SolveRow]]:
        """By slot id, the rows of the version's solve of each slot for that hub pair, ordered
        by arc id; a slot without a solve or without a row of the pair is absent. One read,
        whatever the slot count."""
        ...

    def find(self, solve_id: str) -> SolveRef | None:
        """The version and slot a `solves.id` names, and the key it points to."""
        ...
