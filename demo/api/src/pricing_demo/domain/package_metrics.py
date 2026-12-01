"""The metrics of the package's own summary (`optimizer/metrics.py`), the ones the researchers'
notebook prints: which, in which order and in which unit. The values are never recomputed.

Two names say something else than what the package computes (docs/model-notes.md entries 2 and
30): the "number" of transfers is in minutes, and the money counts the price per minute of ride.
"""

from collections.abc import Mapping
from dataclasses import dataclass

from pricing_demo.domain.numbers import Number

# The column that names the solution file: it is not a metric.
INSTANCE_NAME = "Instance Name"

# In the order of the notebook's table (`metrics.py:101-138, 147-148`).
PACKAGE_METRIC_UNITS: Mapping[str, str] = {
    "Solution Time (s)": "seconds",
    "Obj Value": "objective",
    "Gap (%)": "percent",
    "Approximated Profit": "package_money",
    "Profit": "package_money",
    "Revenue": "package_money",
    "Relaxation Difference max": "chf",
    "Relaxation Difference min": "chf",
    "z_max": "chf",
    "z_min": "chf",
    "p_max": "chf_per_bike_leg",
    "p_min": "chf_per_bike_leg",
    "Number of OD Pairs": "hub_pairs",
    "Total Demand": "travellers",
    "Total Flow (Car)": "travellers",
    "Total Flow (PT Only)": "travellers",
    "Total Flow (Multimodal)": "travellers",
    "Avg Bike Price (for all offered arcs)": "chf_per_bike_leg",
    "Avg Bike Price (Multimodal, Flow ≥ 1)": "chf_per_bike_leg",
    "Avg Number of Transfers (PT Only)": "minutes",
    "Avg Number of Transfers (Multimodal)": "minutes",
    "Total PT Only Arcs": "options",
    "Used PT Only Arcs (Flow >= 1)": "options",
    "Total Multimodal Arcs": "options",
    "Used Multimodal Arcs (Flow >= 1)": "options",
    "PT Only Arcs Usage Ratio": "ratio",
    "Multimodal Arcs Usage Ratio": "ratio",
}


@dataclass(frozen=True)
class PackageMetric:
    """A metric under the package's name; no number when the package has nothing to average."""

    name: str
    number: Number | None


def package_metrics(summary: Mapping[str, object] | None) -> tuple[PackageMetric, ...]:
    """The metrics of a stored summary, in the notebook's order; none when no summary is stored."""
    if summary is None:
        return ()
    return tuple(
        PackageMetric(name, _number(summary.get(name), unit))
        for name, unit in PACKAGE_METRIC_UNITS.items()
    )


def _number(value: object, unit: str) -> Number | None:
    if isinstance(value, bool) or not isinstance(value, int | float):
        return None
    return Number(value, unit, "package_summary", "advanced")
