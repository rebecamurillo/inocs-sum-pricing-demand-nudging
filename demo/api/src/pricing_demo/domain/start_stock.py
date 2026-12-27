"""The start stock of a slot: the bikes each station holds when the slot begins (story p1-3,
ARCHITECTURE.md § 3.2, model-notes "Input overrides of the adapter").

A pricing version's stock rule says where a slot's stock comes from: `seeded`, every slot from
its own seeded draw (the instance's `inventory_start`); `chained-stock`, every slot after the
first from the end stock its previous slot left (rule `chained-stock v1`). Its stock scale
multiplies the seeded draw, capped at each station's capacity (rule `more-bikes v1`). The
capacities never change. A seeded version at scale 1 has no start stock of its own (`None`):
its keys, files and results are those of a version before stock rules existed.

Pure: no I/O.
"""

import math
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, replace
from types import MappingProxyType

from pricing_demo.domain.build_plan import sha256_of
from pricing_demo.domain.pricing_versions import (
    CHAINED,
    SEEDED,
    STOCK_RULES,
    STOCK_SCALE_MAX,
    STOCK_SCALE_MIN,
    StockRule,
    StockRuleNotAllowed,
    StockScaleNotAllowed,
)
from pricing_demo.domain.read_model import StationBikesRow

__all__ = [
    "CHAINED",
    "CHAINED_STOCK_RULE",
    "MORE_BIKES_RULE",
    "SEEDED",
    "STOCK_RULES",
    "STOCK_SCALE_MAX",
    "STOCK_SCALE_MIN",
    "StartStock",
    "StockRule",
    "chained",
    "check_stock_rule",
    "check_stock_scale",
    "more_bikes",
    "round_half_up",
    "with_start",
]

CHAINED_STOCK_RULE = "chained-stock v1"
MORE_BIKES_RULE = "more-bikes v1"


def _normal(value: float) -> float | int:
    """20 and 20.0 are the same stock: both hash as 20 (as `pricing_keys` normalises)."""
    if isinstance(value, float) and value.is_integer():
        return int(value)
    return value


def round_half_up(value: float) -> int:
    """`floor(x + 0.5)`: 4.5 → 5 and 2.5 → 3, never Python's round half to even."""
    return math.floor(value + 0.5)


@dataclass(frozen=True)
class StartStock:
    """The start stock of one slot by station id, the rules that made it (in the order
    chained, more-bikes) and, for `more-bikes v1`, the bikes it added and the bikes that did not
    fit under a station's capacity."""

    bikes: Mapping[str, float]
    rules: tuple[str, ...]
    bikes_added: int | None
    bikes_not_fitted: int | None

    def __post_init__(self) -> None:
        object.__setattr__(self, "bikes", MappingProxyType(dict(self.bikes)))

    @property
    def sha256(self) -> str:
        """The sha256 of the canonical JSON of the stock, sorted by station id."""
        return sha256_of({station: _normal(value) for station, value in self.bikes.items()})

    def key_part(self) -> dict[str, object]:
        """What a solve or simulation key holds of the stock."""
        return {"rules": list(self.rules), "sha256": self.sha256}


def more_bikes(
    stations: Sequence[StationBikesRow],
    scale: float,
    rules: tuple[str, ...] = (MORE_BIKES_RULE,),
) -> StartStock:
    """Each station `min(capacity, round_half_up(scale x inventory_start))`; scale 1 gives the
    seeded stock, with 0 bikes added and 0 not fitted."""
    bikes: dict[str, float] = {}
    added = not_fitted = 0
    for row in stations:
        wanted = round_half_up(scale * row.inventory_start)
        start = min(row.capacity, wanted)
        bikes[row.station_id] = start
        added += round_half_up(start - row.inventory_start)
        not_fitted += max(0, round_half_up(wanted - row.capacity))
    return StartStock(bikes, rules, added, not_fitted)


def chained(stations: Sequence[StationBikesRow], previous_end: Mapping[str, float]) -> StartStock:
    """Each station of the slot takes the previous slot's end stock, capped at its capacity; a
    station absent from `previous_end` keeps its seeded `inventory_start` (the stations of one
    instance version come from one snapshot, so this is not expected; it is stated so the rule
    is deterministic)."""
    bikes = {
        row.station_id: min(row.capacity, previous_end.get(row.station_id, row.inventory_start))
        for row in stations
    }
    return StartStock(bikes, (CHAINED_STOCK_RULE,), None, None)


def with_start(
    stations: Sequence[StationBikesRow], stock: StartStock | None
) -> tuple[StationBikesRow, ...]:
    """The rows with `inventory_start` replaced by the stock (same order, capacities as they
    are); `None` gives the rows as they are."""
    if stock is None:
        return tuple(stations)
    return tuple(
        replace(row, inventory_start=stock.bikes.get(row.station_id, row.inventory_start))
        for row in stations
    )


def check_stock_rule(value: object) -> None:
    if not isinstance(value, str) or value not in STOCK_RULES:
        raise StockRuleNotAllowed(value)


def check_stock_scale(value: object) -> None:
    if (
        isinstance(value, bool)
        or not isinstance(value, int | float)
        or not math.isfinite(value)
        or not STOCK_SCALE_MIN <= value <= STOCK_SCALE_MAX
    ):
        raise StockScaleNotAllowed(value)
