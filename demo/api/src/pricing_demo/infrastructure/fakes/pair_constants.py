from collections.abc import Collection, Sequence

from pricing_demo.domain.pair_constants import PairConstant


class InMemoryPairConstants:
    """The rows in a dict; passes the same contract as the PostgreSQL adapter. `fail_for` names
    the versions whose `add` raises, for the tests of a failure."""

    def __init__(self, fail_for: Collection[str] = ()) -> None:
        self._rows: dict[str, dict[tuple[str, str], tuple[PairConstant, str]]] = {}
        self.fail_for = set(fail_for)

    def of_version(self, version_id: str) -> Sequence[PairConstant]:
        rows = self._rows.get(version_id, {})
        return [rows[pair][0] for pair in sorted(rows)]

    def has(self, version_id: str) -> bool:
        return bool(self._rows.get(version_id))

    def add(self, version_id: str, constants: Sequence[PairConstant], rule_id: str) -> None:
        if version_id in self.fail_for:
            raise OSError(f"the pair constants of {version_id} could not be written")
        rows = self._rows.setdefault(version_id, {})
        for item in constants:
            rows.setdefault((item.origin, item.destination), (item, rule_id))

    def total_baseline(self, version_id: str) -> int | None:
        rows = self._rows.get(version_id)
        if not rows:
            return None
        return sum(item.baseline for item, _ in rows.values())

    def rule_ids(self, version_id: str) -> set[str]:
        return {rule for _, rule in self._rows.get(version_id, {}).values()}
