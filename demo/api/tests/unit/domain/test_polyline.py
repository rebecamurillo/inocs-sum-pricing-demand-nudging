"""The route polylines of `geometry.json`: Douglas-Peucker at 10 m, 5 decimals, `[lat, lon]`
(story p2-3, criterion 4)."""

import itertools
import math
from typing import Any

from pricing_demo.domain.polyline import SIMPLIFY_TOLERANCE_M, route_polyline, simplify

# About 1.11 m per 1e-5 degree of latitude.
METRES_PER_DEGREE = 6_371_000.0 * math.pi / 180


def deviation_m(
    point: tuple[float, float], a: tuple[float, float], b: tuple[float, float]
) -> float:
    """The distance in metres from `point` to the segment a-b, near Geneva."""
    scale = math.cos(math.radians(a[0]))

    def xy(p: tuple[float, float]) -> tuple[float, float]:
        return ((p[1] - a[1]) * METRES_PER_DEGREE * scale, (p[0] - a[0]) * METRES_PER_DEGREE)

    px, py = xy(point)
    bx, by = xy(b)
    length = bx * bx + by * by
    t = 0.0 if not length else max(0.0, min(1.0, (px * bx + py * by) / length))
    return math.hypot(px - t * bx, py - t * by)


def test_a_straight_line_collapses_to_its_ends() -> None:
    line = [(46.2 + i * 0.001, 6.14) for i in range(20)]
    assert simplify(line, 10.0) == ((46.2, 6.14), line[-1])


def test_a_bend_above_the_tolerance_is_kept_and_one_below_is_dropped() -> None:
    # 20 m off the straight line from the first point to the last: kept.
    far = 20 / METRES_PER_DEGREE
    assert simplify([(46.2, 6.14), (46.201, 6.14 + far), (46.202, 6.14)], 10.0) == (
        (46.2, 6.14),
        (46.201, 6.14 + far),
        (46.202, 6.14),
    )
    # 5 m off: dropped.
    near = 5 / METRES_PER_DEGREE
    assert simplify([(46.2, 6.14), (46.201, 6.14 + near), (46.202, 6.14)], 10.0) == (
        (46.2, 6.14),
        (46.202, 6.14),
    )


def test_short_lines_are_kept_as_they_are() -> None:
    assert simplify([], 10.0) == ()
    assert simplify([(46.2, 6.14)], 10.0) == ((46.2, 6.14),)
    assert simplify([(46.2, 6.14), (46.3, 6.15)], 10.0) == ((46.2, 6.14), (46.3, 6.15))


def test_the_deviation_of_a_dense_curve_stays_within_the_tolerance() -> None:
    # A quarter circle of 1 km radius, a point every 0.5 degrees of arc.
    centre = (46.2, 6.14)
    radius = 1000 / METRES_PER_DEGREE
    scale = math.cos(math.radians(centre[0]))
    curve = [
        (
            centre[0] + radius * math.sin(math.radians(a / 2)),
            centre[1] + radius * math.cos(math.radians(a / 2)) / scale,
        )
        for a in range(0, 181)
    ]

    kept = simplify(curve, SIMPLIFY_TOLERANCE_M)

    assert 2 < len(kept) < len(curve)
    assert kept[0] == curve[0]
    assert kept[-1] == curve[-1]
    indexes = [curve.index(point) for point in kept]
    for start, end in itertools.pairwise(indexes):
        for point in curve[start:end]:
            assert deviation_m(point, curve[start], curve[end]) <= SIMPLIFY_TOLERANCE_M


def test_route_polyline_joins_legs_in_order_and_rounds_to_5_decimals() -> None:
    far = 50 / METRES_PER_DEGREE
    stored: list[dict[str, Any]] = [
        {"leg_idx": 1, "geometry": [[46.2010000004, 6.14 + far], [46.2020000001, 6.140000004]]},
        {"leg_idx": 0, "geometry": [[46.2000000003, 6.1400000002], [46.2010000004, 6.14 + far]]},
    ]

    polyline = route_polyline(stored)

    # The shared point between the legs appears once; every coordinate has 5 decimals.
    assert polyline == ((46.2, 6.14), (46.201, round(6.14 + far, 5)), (46.202, 6.14))
    for lat, lon in polyline:
        assert round(lat, 5) == lat
        assert round(lon, 5) == lon


def test_route_polyline_drops_points_that_round_to_the_same_place() -> None:
    stored = [{"leg_idx": 0, "geometry": [[46.2, 6.14], [46.200000001, 6.140000001]]}]
    assert route_polyline(stored) == ((46.2, 6.14),)


def test_no_or_malformed_geometry_gives_no_polyline() -> None:
    assert route_polyline(None) == ()
    assert route_polyline([]) == ()
    assert route_polyline("not a list") == ()
    assert route_polyline([{"leg_idx": 0, "geometry": None}]) == ()
    assert route_polyline(["not a leg"]) == ()
    assert route_polyline([{"geometry": [[46.2, 6.14]]}]) == ()
    assert route_polyline([{"leg_idx": "0", "geometry": [[46.2, 6.14]]}]) == ()
    assert route_polyline([{"leg_idx": 0, "geometry": [[46.2]]}]) == ()
    assert route_polyline([{"leg_idx": 0, "geometry": [["46.2", 6.14]]}]) == ()
    assert route_polyline([{"leg_idx": 0, "geometry": [[True, 6.14]]}]) == ()
    assert route_polyline([{"leg_idx": 0, "geometry": "line"}]) == ()
