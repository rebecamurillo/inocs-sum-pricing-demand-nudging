"""The guard of the day routes (`GET …/day`, `GET …/hub-pair-slot-prices`): a version whose day
run has started, else 404 or 409 `no_result`."""

from collections.abc import Iterable

from pricing_demo.application.ports.pricing_versions import PricingVersions
from pricing_demo.domain.pricing_versions import NoResult, PricingVersion, PricingVersionNotFound
from pricing_demo.domain.runs import Run, RunState, was_claimed
from pricing_demo.domain.slot_states import day_run_of


def stored_version(pricing_versions: PricingVersions, version_id: str) -> PricingVersion:
    """The version; `PricingVersionNotFound` for an unknown id, `NoResult` for a draft."""
    version = pricing_versions.get(version_id)
    if version is None:
        raise PricingVersionNotFound(version_id)
    if version.status == "draft":
        raise NoResult(version_id)
    return version


def ensure_day_started(version: PricingVersion, runs: Iterable[Run]) -> None:
    """`NoResult` unless the version's day run has started: none when every day run was
    cancelled while queued, or one still queued that no worker has claimed. A run queued again
    after a restart was claimed: its day has started."""
    day_run = day_run_of(runs)
    if day_run is None or (day_run.state is RunState.QUEUED and not was_claimed(day_run)):
        raise NoResult(version.id)
