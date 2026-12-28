"""The committed sample bundle, read as Play reads it: its files agree with each other (epic p2).

`tests/integration/test_sample_bundle.py` proves the committed folder is what `play-export`
writes for `sample.yaml`; that needs PostgreSQL. These tests run in `make check` on the files
alone, so a hand edit or a partial regeneration of `web/public/play/` that breaks a rule between
files (`check_bundle`), a hash, a join key or a day total fails without Docker.
"""

from pathlib import Path
from typing import cast

import pytest

from pricing_demo.domain.play_bundle import (
    BundleIndex,
    City,
    DayFile,
    Days,
    Geometry,
    Manifest,
    NotSeparable,
    Pairs,
    PlayBundle,
    QuietStop,
    TravellerStop,
    WhoPays,
    check_bundle,
)
from pricing_demo.domain.play_export import bundle_id_of, index_entry
from pricing_demo.infrastructure.config.settings import DEMO_DIR
from pricing_demo.infrastructure.play_bundle.schema import parse_document

PUBLIC_PLAY = DEMO_DIR / "web" / "public" / "play"
SET_ID = "sample"
MODES = ("pt_bike", "pt_only", "car")


def _read(kind: str, path: Path) -> object:
    return parse_document(kind, path.read_text(encoding="utf-8"))


def _folder() -> Path:
    folders = sorted(path for path in PUBLIC_PLAY.glob(f"{SET_ID}-*") if path.is_dir())
    assert len(folders) == 1, [folder.name for folder in folders]
    return folders[0]


@pytest.fixture(scope="module")
def folder() -> Path:
    return _folder()


def _load(folder: Path) -> PlayBundle:
    day_files = {
        path.name.removeprefix("day-").removesuffix(".json"): cast(DayFile, _read("day.json", path))
        for path in sorted(folder.glob("day-*.json"))
    }
    return PlayBundle(
        manifest=cast(Manifest, _read("manifest.json", folder / "manifest.json")),
        city=cast(City, _read("city.json", folder / "city.json")),
        days=cast(Days, _read("days.json", folder / "days.json")),
        day_files=day_files,
        pairs=cast(Pairs, _read("pairs.json", folder / "pairs.json")),
        geometry=cast(Geometry, _read("geometry.json", folder / "geometry.json")),
        who_pays=cast(WhoPays, _read("who-pays.json", folder / "who-pays.json")),
    )


@pytest.fixture(scope="module")
def bundle(folder: Path) -> PlayBundle:
    return _load(folder)


def test_the_committed_sample_bundle_passes_the_rules_between_its_files(
    bundle: PlayBundle,
) -> None:
    check_bundle(bundle)


def test_the_folder_name_is_the_hash_of_the_bundle_content(
    bundle: PlayBundle, folder: Path
) -> None:
    assert bundle.manifest.bundle_id == folder.name == bundle_id_of(bundle)


def test_the_index_entry_is_the_one_the_manifest_gives(bundle: PlayBundle) -> None:
    index = cast(BundleIndex, _read("index.json", PUBLIC_PLAY / "index.json"))
    (entry,) = [item for item in index.bundles if item.id == bundle.manifest.bundle_id]
    assert entry == index_entry(bundle.manifest)
    assert index.default == bundle.manifest.bundle_id


def test_every_day_of_days_json_is_a_cell_an_extra_day_or_a_flat_day(
    bundle: PlayBundle,
) -> None:
    manifest = bundle.manifest
    days = bundle.days.days
    cells = {cell.day_id for cell in manifest.board.cells}
    extras = {extra.id for extra in manifest.extra_days}
    flats = {day_id for day_id, day in days.items() if day.kind == "flat"}

    assert {d for d, day in days.items() if day.kind == "cell"} == cells
    assert {d for d, day in days.items() if day.kind == "extra"} == extras
    assert set(days) == cells | extras | flats
    assert manifest.reference_day_id in extras
    assert "flat" in flats
    assert all(d == "flat" or d.startswith("flat-") for d in flats)
    assert {day.flat_day_id for day in days.values() if day.kind != "flat"} <= flats


def test_every_route_a_screen_draws_has_its_geometry(bundle: PlayBundle) -> None:
    keys = set(bundle.geometry.routes)
    wanted: set[str] = set()
    for day_file in bundle.day_files.values():
        for step in day_file.steps:
            if step is None:
                continue
            for pair in step.pairs:
                wanted.update(f"{step.time}/{offer.arc_id}" for offer in pair.offers)
    for block in (bundle.pairs.traveller, bundle.pairs.worked_example):
        for steps in block.days.values():
            for time, pair_step in steps.items():
                wanted.update(f"{time}/{offer.arc_id}" for offer in pair_step.offers)
                wanted.update(f"{time}/{option.arc_id}" for option in pair_step.split)
        for time, modes in block.steps.items():
            wanted.update(f"{time}/{option.arc_id}" for option in (*modes.pt_only, *modes.car))

    assert wanted, "no route is named by the bundle"
    assert sorted(wanted - keys) == []


def test_the_traveller_pair_is_the_stop_pair_and_the_worked_example(
    bundle: PlayBundle,
) -> None:
    stops = bundle.manifest.stops
    (traveller,) = [stop for stop in stops if isinstance(stop, TravellerStop)]
    (quiet,) = [stop for stop in stops if isinstance(stop, QuietStop)]
    hubs = {hub.id: hub.name for hub in bundle.city.hubs}
    pair = (traveller.pair.origin_hub, traveller.pair.destination_hub)

    for block in (bundle.pairs.traveller, bundle.pairs.worked_example):
        assert (block.origin_hub, block.destination_hub) == pair
    assert quiet.pair == traveller.pair
    assert (hubs[pair[0]], hubs[pair[1]]) == (
        traveller.pair.origin_name,
        traveller.pair.destination_name,
    )
    assert quiet.time > traveller.time


def test_no_stop_falls_on_a_missing_step_of_the_reference_day(bundle: PlayBundle) -> None:
    manifest = bundle.manifest
    reference = bundle.days.days[manifest.reference_day_id]
    for stop in manifest.stops:
        assert reference.steps[manifest.steps.index(stop.time)] is not None, stop.time


def test_the_day_totals_agree_with_each_other(bundle: PlayBundle) -> None:
    for day_id, day in bundle.days.days.items():
        totals = day.totals
        share = [getattr(totals.share_of_100, mode).value for mode in MODES]
        own_steps = {step.time for step in day.steps if step is not None}

        assert sum(cast(list[int], share)) == 100, day_id
        assert all(float(value).is_integer() for value in share), day_id
        assert totals.riders_of_100.value == totals.share_of_100.pt_bike.value, day_id
        assert totals.riders_of_100.rule == "largest-remainder", day_id
        assert set(totals.steps_present) <= own_steps, day_id
        if day.flat_day_id is not None:
            flat = bundle.days.days[day.flat_day_id]
            flat_steps = {step.time for step in flat.steps if step is not None}
            assert set(totals.steps_present) == own_steps & flat_steps, day_id


def test_a_flat_day_compares_with_itself(bundle: PlayBundle) -> None:
    for day_id, day in bundle.days.days.items():
        if day.kind != "flat":
            continue
        for mode in MODES:
            assert getattr(day.totals.net_change_vs_flat, mode).value == 0, (day_id, mode)
        assert isinstance(bundle.who_pays.days[day_id], NotSeparable), day_id


def test_who_pays_names_each_hub_by_its_place_name(bundle: PlayBundle) -> None:
    hubs = {hub.id: hub.name for hub in bundle.city.hubs}
    assert set(bundle.who_pays.days) == set(bundle.days.days)
    for day_id, by_hub in bundle.who_pays.days.items():
        if isinstance(by_hub, NotSeparable):
            continue
        for hub_id, pays in by_hub.items():
            assert pays.name == hubs[hub_id], (day_id, hub_id)
