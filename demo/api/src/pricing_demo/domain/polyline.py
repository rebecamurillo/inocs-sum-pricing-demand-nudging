"""The route polylines of the Play bundle's `geometry.json` (story p2-3, criterion 4).

A stored option geometry (`route_options.geometry`) is a list of `{leg_idx, geometry}` whose
`geometry` is `[lat, lon]` pairs (see `trip_quotes.leg_geometry`). `route_polyline` joins the
legs in `leg_idx` order and simplifies the line with Douglas-Peucker at `SIMPLIFY_TOLERANCE_M`,
measured in metres on a local equirectangular projection around the line's first point, then
rounds every coordinate to 5 decimals (about 1 m). Points stay `[lat, lon]` as stored; the web
turns them into `[lon, lat]` where a map needs it. Pure, stdlib only.
"""

import math
from collections.abc import Sequence
from typing import Any

from pricing_demo.domain.trip_quotes import EARTH_RADIUS_M

SIMPLIFY_TOLERANCE_M = 10.0
DECIMALS = 5

Point = tuple[float, float]


def _projected(points: Sequence[Point]) -> list[tuple[float, float]]:
    lat0, lon0 = points[0]
    scale = math.cos(math.radians(lat0))
    return [
        (
            math.radians(lon - lon0) * EARTH_RADIUS_M * scale,
            math.radians(lat - lat0) * EARTH_RADIUS_M,
        )
        for lat, lon in points
    ]


def _distance(p: tuple[float, float], a: tuple[float, float], b: tuple[float, float]) -> float:
    """The distance from `p` to the segment a-b."""
    dx, dy = b[0] - a[0], b[1] - a[1]
    length = dx * dx + dy * dy
    if not length:
        return math.hypot(p[0] - a[0], p[1] - a[1])
    t = max(0.0, min(1.0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / length))
    return math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy)


def simplify(points: Sequence[Point], tolerance_m: float) -> tuple[Point, ...]:
    """Douglas-Peucker: the points of the line to keep so that no dropped point lies more than
    `tolerance_m` from the kept line; both ends are kept."""
    if len(points) < 3:
        return tuple(points)
    xy = _projected(points)
    keep = [False] * len(points)
    keep[0] = keep[-1] = True
    pending = [(0, len(points) - 1)]
    while pending:
        start, end = pending.pop()
        farthest, index = 0.0, -1
        for i in range(start + 1, end):
            found = _distance(xy[i], xy[start], xy[end])
            if found > farthest:
                farthest, index = found, i
        if index >= 0 and farthest > tolerance_m:
            keep[index] = True
            pending.extend([(start, index), (index, end)])
    return tuple(point for point, kept in zip(points, keep, strict=True) if kept)


def _without_repeats(points: Sequence[Point]) -> list[Point]:
    found: list[Point] = []
    for point in points:
        if not found or found[-1] != point:
            found.append(point)
    return found


def _number(value: object) -> bool:
    return isinstance(value, int | float) and not isinstance(value, bool)


def _leg_points(leg: object) -> tuple[int, list[Point]] | None:
    if not isinstance(leg, dict):
        return None
    index, line = leg.get("leg_idx"), leg.get("geometry")
    if not isinstance(index, int) or isinstance(index, bool) or not isinstance(line, list):
        return None
    points: list[Point] = []
    for item in line:
        if not isinstance(item, list | tuple) or len(item) < 2:
            return None
        if not (_number(item[0]) and _number(item[1])):
            return None
        points.append((float(item[0]), float(item[1])))
    return index, points


def route_polyline(option_geometry: Any) -> tuple[Point, ...]:
    """The option's stored legs joined in `leg_idx` order, simplified at 10 m and rounded to 5
    decimals, `[lat, lon]`; `()` when nothing usable is stored."""
    if not isinstance(option_geometry, list):
        return ()
    legs: list[tuple[int, list[Point]]] = []
    for leg in option_geometry:
        found = _leg_points(leg)
        if found is None:
            return ()
        legs.append(found)
    joined = _without_repeats(
        [point for _, points in sorted(legs, key=lambda leg: leg[0]) for point in points]
    )
    if not joined:
        return ()
    kept = simplify(joined, SIMPLIFY_TOLERANCE_M)
    return tuple(
        _without_repeats([(round(lat, DECIMALS), round(lon, DECIMALS)) for lat, lon in kept])
    )
