"""The grid of a day: the slot times from `from` to `to`, `every` minutes apart, anchored at
`from` (ARCHITECTURE.md § 5, BR-1a).

The grid is the server's: a client never computes it. Whether `from` and `to` lie on the 15-min
grid of a day is the save's rule (`pricing_versions.next_day`), not this function's. Pure: no
I/O, no other domain module.
"""

from dataclasses import dataclass

from pricing_demo.domain.errors import DomainError

EVERY_ALLOWED: tuple[int, ...] = (15, 30, 60, 120)


class EveryNotAllowed(DomainError):
    def __init__(self, every: int) -> None:
        self.every = every
        allowed = ", ".join(str(item) for item in EVERY_ALLOWED)
        super().__init__(f"Every {every} min is not allowed: the step is one of {allowed} min.")


class ToNotAfterFrom(DomainError):
    def __init__(self, from_: str, to: str) -> None:
        self.from_ = from_
        self.to = to
        super().__init__(f"To {to} is not after From {from_}.")


@dataclass(frozen=True)
class GridTime:
    """One time of the grid, `HHMM`, and whether it is the last of the day."""

    time: str
    is_last: bool


def _minutes(value: str) -> int:
    return int(value[:2]) * 60 + int(value[2:])


def _hhmm(minutes: int) -> str:
    return f"{minutes // 60:02d}{minutes % 60:02d}"


def day_grid(from_: str, to: str, every: int) -> tuple[GridTime, ...]:
    """The times `from + k * every` up to `to` included; the last is `is_last`. Refuses an
    `every` outside `EVERY_ALLOWED` (`EveryNotAllowed`), then a `to` not after `from`
    (`ToNotAfterFrom`)."""
    if every not in EVERY_ALLOWED:
        raise EveryNotAllowed(every)
    start, end = _minutes(from_), _minutes(to)
    if end <= start:
        raise ToNotAfterFrom(from_, to)
    found = list(range(start, end + 1, every))
    return tuple(GridTime(_hhmm(item), index == len(found) - 1) for index, item in enumerate(found))
