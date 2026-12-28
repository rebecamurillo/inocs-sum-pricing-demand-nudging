from collections.abc import Collection, Mapping, Sequence
from datetime import datetime
from typing import Protocol

from pricing_demo.domain.city_instances import Number
from pricing_demo.domain.pricing_versions import (
    DEFAULT_STOCK_SCALE,
    SEEDED,
    DraftDay,
    PricingGoals,
    PricingVersion,
    PricingVersionSummary,
    Slot,
    StockRule,
    VersionState,
)
from pricing_demo.domain.runs import Run


class PricingVersions(Protocol):
    """Pricing versions and the slots of their day."""

    def create_draft(
        self,
        instance_version_id: str,
        name: str | None,
        goals: PricingGoals,
        day: DraftDay,
        based_on_id: str | None,
        created_at: datetime,
        kept_from_id: str | None = None,
        stock_rule: StockRule = SEEDED,
        stock_scale: Number = DEFAULT_STOCK_SCALE,
    ) -> PricingVersion:
        """Take `next_pricing_letter` of the instance version and increment it under a row
        lock, in one transaction with the insert of the draft (named `Version {letter}` when
        `name` is None, with the origin `day`) and its day and slots, remembering
        `kept_from_id`, the version whose values it kept, and its stock rule and stock scale
        (checked by the caller). Raises `InstanceVersionNotFound`,
        and `UnknownBasedOn` when `based_on_id` is not (or no longer) a pricing version of
        the instance version."""
        ...

    def get(self, version_id: str) -> PricingVersion | None: ...

    def slot_ids(self, version_id: str) -> Sequence[str]:
        """The ids of the version's slots ordered by time; empty for a version with none."""
        ...

    def slots_of(self, version_id: str) -> Sequence[Slot]:
        """The version's slots ordered by time."""
        ...

    def list_for(self, instance_version_id: str) -> Sequence[PricingVersionSummary]:
        """The instance version's pricing versions in letter order, each with its state by
        `version_state` (its day run, its slots merged across its pricing runs, its active run
        and that run's queue position)."""
        ...

    def pricing_runs(self, version_id: str) -> Sequence[Run]:
        """Every run of kind `pricing` of the version, any scope, with its steps, by
        `(queued_at, id)`."""
        ...

    def priced_slots(self, version_id: str) -> frozenset[str]:
        """The ids of the version's slots for which `is_priced` holds: its solve of the slot has
        a solution (`sol_count > 0`) and both schemes are simulated under one same rule."""
        ...

    def version_state(self, version_id: str) -> VersionState:
        """The state `list_for` gives the version. Raises `PricingVersionNotFound`."""
        ...

    def previous_sealed(self, instance_version_id: str) -> PricingVersion | None:
        """The sealed pricing version of the instance version with the highest letter."""
        ...

    def update_draft(
        self,
        version_id: str,
        changes: Mapping[str, Number | None],
        name: str | None = None,
        day: DraftDay | None = None,
        stock_rule: StockRule | None = None,
        stock_scale: Number | None = None,
    ) -> PricingVersion:
        """Set the named goals (the integrated fare may be set to None), leaving the others as
        stored, and the name, the stock rule and
        the stock scale when given (None: unchanged); when
        `day` is given, set the day's date, from, to and every and replace the version's slots
        by `day.slots`, in the same transaction under the version's row lock. Raises
        `PricingVersionNotFound` and `VersionSealed`; nothing is stored then."""
        ...

    def last_pricing_model_duration_s(self, dataset_id: str, radius_m: float) -> float | None:
        """The seconds of the most recent finished `pricing_model` step of a pricing run on an
        instance version with this data set and radius; a step that kept its output (no work)
        does not count. None when there is none."""
        ...

    def latest_run(self, version_id: str) -> Run | None:
        """The version's most recently queued pricing run (never a simulation run), with its
        steps."""
        ...

    def active_run_id(self, version_id: str) -> str | None:
        """The id of the version's queued or running run of any kind, or None."""
        ...

    def queue_run(self, run: Run, seal_at: datetime | None, checked: PricingGoals | None) -> None:
        """In one transaction under the version's row lock: seal the draft when `seal_at` is
        given (only when its goals still equal `checked`; `DraftChanged` otherwise), then store
        the run with its steps. Raises `PricingVersionNotFound`, and `RunActive` when the
        version already has a queued or running run; nothing is stored then."""
        ...

    def delete(self, version_id: str) -> None:
        """In one transaction, remove the version with its slots, its solves, its links to
        simulations and its finished runs (their steps). Raises `PricingVersionNotFound`, and
        `RunActive` while a run of it is queued or running, and `IsShowcase` while it is the
        showcase; nothing is removed then. The
        instance version's next letter never decreases."""
        ...

    def letters_by_instance_version(
        self, instance_version_ids: Collection[str]
    ) -> Mapping[str, Sequence[str]]:
        """The letters of each instance version's pricing versions, in letter order; a version
        without any is absent."""
        ...
