"""The constants of each hub pair of an instance version: its baseline travellers (at 100 %)
and the parking time of its car option, drawn by the demonstrator (rule `baseline-per-pair v1`,
model-notes).

The package draws a demand per pair in the order of its routes and a parking time per car arc
(`instance/generator.py:110-115`, `:159`); the demonstrator draws both once per pair from a
generator of its own, so a pair's constants do not depend on which other pairs exist. Pure: no
I/O.
"""

import math
import random
from collections.abc import Iterable, Sequence
from dataclasses import dataclass

from pricing_demo.domain.city_instances import Number

BASELINE_RULE_ID = "baseline-per-pair v1"


@dataclass(frozen=True)
class PairConstant:
    origin: str
    destination: str
    baseline: int
    parking_time_min: float


def baseline_bounds(min_demand: Number, max_demand: Number) -> tuple[int, int]:
    """The lowest and highest baseline of a pair: whole numbers of at least one. The instance
    rules let the demand bounds be below one or not whole; the draw clamps them here."""
    low = max(1, math.ceil(min_demand))
    high = max(low, math.floor(max_demand))
    return low, high


def _seed_text(seed: Number) -> str:
    # The seed is a whole-number parameter: `42` and `42.0` must seed the same generator.
    if isinstance(seed, float) and seed.is_integer():
        return str(int(seed))
    return str(seed)


def draw_pair_constants(
    seed: Number,
    candidate_pairs: Iterable[tuple[str, str]],
    demand_bounds: tuple[Number, Number],
    parking_bounds: tuple[float, float],
) -> list[PairConstant]:
    """One constant per candidate pair, in the order given, each from
    `random.Random(f"{seed}:{origin}:{destination}")`: the baseline first, then the parking
    time."""
    low, high = baseline_bounds(*demand_bounds)
    shown = _seed_text(seed)
    found: list[PairConstant] = []
    for origin, destination in candidate_pairs:
        generator = random.Random(f"{shown}:{origin}:{destination}")
        baseline = generator.randint(low, high)
        parking = generator.uniform(parking_bounds[0], parking_bounds[1])
        found.append(PairConstant(origin, destination, baseline, parking))
    return found


def slot_travellers(baseline: int, level: int) -> int:
    """The travellers of a pair in a slot at a demand level in percent: the baseline scaled and
    rounded half up, in integer arithmetic, and never below one."""
    return max(1, (baseline * level + 50) // 100)


@dataclass(frozen=True)
class SlotTravellers:
    """A slot's travellers at its level: per hub pair at the lowest and the highest baseline a
    pair can draw, and the sum over the instance version's hub pairs (None while it has no
    pair constants). Every figure is `slot_travellers`."""

    per_pair_low: int
    per_pair_high: int
    total: int | None


def travellers_at(
    level: int, bounds: tuple[int, int], baselines: Sequence[int] | None
) -> SlotTravellers:
    """The travellers of a slot at `level`, from the baseline bounds and the stored
    baselines."""
    low, high = bounds
    total = sum(slot_travellers(item, level) for item in baselines) if baselines else None
    return SlotTravellers(slot_travellers(low, level), slot_travellers(high, level), total)
