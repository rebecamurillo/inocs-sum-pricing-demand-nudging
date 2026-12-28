"""`play-export` writes `pairs.json`, `geometry.json` and `who-pays.json` from the days `play-data`
stored on PostgreSQL, with the fake model and its fake tipping prices (CAP-3, story p2-3)."""

from pathlib import Path
from typing import cast

import pytest
from sqlalchemy import Engine

from pricing_demo.domain.play_bundle import (
    City,
    DayFile,
    Days,
    Geometry,
    Manifest,
    NotSeparable,
    Pairs,
    PlayBundle,
    TravellerStop,
    WhoPays,
    check_bundle,
)
from pricing_demo.domain.tipping_prices import TIPPING_PRICE_RULE
from tests.integration.test_play_data import Rig, carry_bikes, compose
from tests.integration.test_play_export import DAY_IDS, export, read, stored

pytestmark = pytest.mark.integration


@pytest.fixture
def rig(migrated_database: Engine, tmp_path: Path) -> Rig:
    composed = compose(migrated_database, tmp_path)
    carry_bikes(composed)
    return composed


def test_details_written(rig: Rig, tmp_path: Path) -> None:
    stored(rig)

    result = export(rig, tmp_path / "play")

    folder = Path(result.path)
    manifest = cast(Manifest, read(folder, "manifest.json"))
    days = cast(Days, read(folder, "days.json"))
    day_files = {day: cast(DayFile, read(folder, f"day-{day}.json", "day.json")) for day in DAY_IDS}
    pairs = cast(Pairs, read(folder, "pairs.json"))
    geometry = cast(Geometry, read(folder, "geometry.json"))
    who_pays = cast(WhoPays, read(folder, "who-pays.json"))
    check_bundle(
        PlayBundle(
            manifest,
            cast(City, read(folder, "city.json")),
            days,
            day_files,
            pairs,
            geometry,
            who_pays,
        )
    )

    stop = manifest.stops[0]
    assert isinstance(stop, TravellerStop)
    traveller = pairs.traveller
    assert (traveller.origin_hub, traveller.destination_hub) == (
        stop.pair.origin_hub,
        stop.pair.destination_hub,
    )
    assert pairs.worked_example == traveller
    assert list(traveller.days) == list(days.days)
    assert sorted(who_pays.days) == sorted(days.days)
    assert who_pays.days["flat"] == NotSeparable(True)

    keys: set[str] = set()
    for steps in traveller.days.values():
        for time, step in steps.items():
            keys |= {f"{time}/{item.arc_id}" for item in step.offers}
            keys |= {f"{time}/{item.arc_id}" for item in step.split}
    for time, others in traveller.steps.items():
        keys |= {f"{time}/{item.arc_id}" for item in (*others.pt_only, *others.car)}
    for day_file in day_files.values():
        for file_step in day_file.steps:
            if file_step is not None:
                keys |= {
                    f"{file_step.time}/{item.arc_id}"
                    for pair in file_step.pairs
                    for item in pair.offers
                }
    assert keys
    assert keys <= set(geometry.routes)

    # The offers under the model carry the fake model's stored tipping prices.
    offered = [
        item
        for steps in (traveller.days[day] for day in DAY_IDS if day != "flat")
        for step in steps.values()
        for item in step.offers
        if item.status != "not_offered"
    ]
    assert offered
    priced = [item for item in offered if item.tipping_price_chf.value is not None]
    assert priced
    assert {item.tipping_price_chf.rule for item in offered} == {TIPPING_PRICE_RULE}
    assert {item.best_other for item in priced} <= {"pt_only", "car"}
