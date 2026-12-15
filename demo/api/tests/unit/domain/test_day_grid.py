import pytest

from pricing_demo.domain.day_grid import EveryNotAllowed, GridTime, ToNotAfterFrom, day_grid


def times(grid: tuple[GridTime, ...]) -> list[str]:
    return [item.time for item in grid]


def test_six_to_eighteen_every_hour_gives_thirteen_slots_the_last_at_eighteen() -> None:
    grid = day_grid("0600", "1800", 60)

    assert len(grid) == 13
    assert (grid[0].time, grid[-1].time) == ("0600", "1800")
    assert [item.is_last for item in grid] == [False] * 12 + [True]


def test_six_to_eighteen_every_thirty_minutes_gives_twenty_five_slots() -> None:
    grid = day_grid("0600", "1800", 30)

    assert len(grid) == 25
    assert times(grid)[:3] == ["0600", "0630", "0700"]
    assert grid[-1] == GridTime("1800", True)


def test_a_to_off_the_hourly_grid_ends_at_the_last_grid_time_before_it() -> None:
    grid = day_grid("0600", "1815", 60)

    assert len(grid) == 13
    assert grid[-1] == GridTime("1800", True)
    assert "1815" not in times(grid)


def test_a_day_shorter_than_its_step_has_one_slot_at_from() -> None:
    assert day_grid("0800", "0830", 60) == (GridTime("0800", True),)


@pytest.mark.parametrize(("from_", "to"), [("1800", "1800"), ("1800", "0600")])
def test_a_to_not_after_from_is_refused(from_: str, to: str) -> None:
    with pytest.raises(ToNotAfterFrom) as refused:
        day_grid(from_, to, 60)

    assert (refused.value.from_, refused.value.to) == (from_, to)
    assert from_ in str(refused.value)
    assert to in str(refused.value)


def test_an_every_of_forty_five_minutes_is_refused() -> None:
    with pytest.raises(EveryNotAllowed) as refused:
        day_grid("0600", "1800", 45)

    assert refused.value.every == 45
    assert "45" in str(refused.value)
