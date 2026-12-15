from pricing_demo.application.ports.clock import Clock
from pricing_demo.application.ports.showcase import Showcase, ShowcaseMark
from pricing_demo.application.result_lookup import ResultLookup
from pricing_demo.domain.pricing_versions import NoResult, ResultNotFound


class MarkShowcase:
    """Makes a finished pricing version and the slot it names the showcase. The slot is
    required, read by the one slot parser and never replaced by another: refused (`NoResult`)
    for a version without a result or a slot without one, `SlotUnknown` for a key that names
    no slot of the version."""

    def __init__(self, lookup: ResultLookup, showcase: Showcase, clock: Clock) -> None:
        self._lookup = lookup
        self._showcase = showcase
        self._clock = clock

    def execute(self, version_id: str, slot: str) -> ShowcaseMark:
        try:
            found = self._lookup.find_exact(version_id, slot)
        except ResultNotFound as error:
            raise NoResult(version_id) from error
        at = self._clock.now()
        self._showcase.mark(version_id, found.slot_id, at)
        return ShowcaseMark(version_id, found.slot_id, at)
