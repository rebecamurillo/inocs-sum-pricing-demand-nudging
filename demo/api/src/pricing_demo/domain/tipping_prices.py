"""Rule `tipping-price v1`: the tipping price and the best other option of each offered bike trip.

The numbers are the package's: the per-arc bound of its `optimizer/p_off.py` (lines 79-80)
computed by the pricing-model adapter with the floor `TIPPING_P_BAR` and the
margin `TIPPING_TOL`, once on the full pair and once on each restriction of it (its public
transport only options, its car options). This rule only compares those numbers: it holds no
formula of the package.

- The tipping price of an offered arc is the full run's value; it is null when the package
  disabled the arc (price has no effect on it), skipped its pair (no competitor) or the value
  is clamped at the floor.
- The best other option is the restriction whose value is lower (the competitor that is
  cheaper to beat), public transport on a tie; the one that has a value when only one has;
  null when neither has.
"""

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Literal

TIPPING_PRICE_RULE = "tipping-price v1"
# The floor and the margin the adapter gives the package: low enough that each value is the
# package's own bound (`p_off.py:79`), unclamped and with nothing added.
TIPPING_P_BAR = -1000.0
TIPPING_TOL = 0.0

BestOther = Literal["pt_only", "car"]
BEST_OTHERS: tuple[BestOther, ...] = ("pt_only", "car")

# `(origin hub, destination hub, arc id)` of an option, as in `SolveRow`.
Arc = tuple[str, str, str]


@dataclass(frozen=True)
class TippingPrice:
    """The tipping price of one offered bike option, in CHF (it may be negative), and the
    option it is measured against."""

    origin_hub: str
    destination_hub: str
    arc_id: str
    tipping_price_chf: float | None
    best_other: BestOther | None
    rule_id: str = TIPPING_PRICE_RULE


@dataclass(frozen=True)
class PoffRun:
    """One result of the package's per-arc bound (`optimizer/p_off.py`), in plain types: the
    value of each arc it priced, the arcs it disabled and the pairs it skipped."""

    p_off: Mapping[Arc, float]
    disabled: frozenset[Arc]
    skipped: frozenset[tuple[str, str]]

    def value(self, arc: Arc) -> float | None:
        """The arc's value, or None when the run has none for it."""
        if arc in self.disabled or (arc[0], arc[1]) in self.skipped:
            return None
        return self.p_off.get(arc)


def _best_other(arc: Arc, pt_only: PoffRun, car: PoffRun) -> BestOther | None:
    by_pt, by_car = pt_only.value(arc), car.value(arc)
    if by_pt is None and by_car is None:
        return None
    if by_car is None:
        return "pt_only"
    if by_pt is None:
        return "car"
    return "car" if by_car < by_pt else "pt_only"


def tipping_prices_of(
    offered: Sequence[Arc], full: PoffRun, pt_only: PoffRun, car: PoffRun
) -> tuple[TippingPrice, ...]:
    """One tipping price per offered arc, in the order of `offered`."""
    found: list[TippingPrice] = []
    for arc in offered:
        value = full.value(arc)
        if value is not None and value <= TIPPING_P_BAR:
            value = None
        found.append(TippingPrice(*arc, value, _best_other(arc, pt_only, car)))
    return tuple(found)
