"""The sample bundle Play ships with: `demo/web/public/play/` is exactly what `play-data` and
`play-export` give for `sample.yaml` on the fake adapters (PA-13, Q-A6, story p2-4).

`play-data` stores the sample's days once for the module through the rig of
`test_play_data.py`, with the fake simulation rule staged mostly on travel time and the fake
city returning the bikes its bike + PT trips take (`STAGED`), so that bike trips are carried
over the whole chained day. The committed folder is reproduced from them byte for byte, export
time excluded.

Regenerate the committed bundle after a change to the export or to `sample.yaml` with
`PLAY_SAMPLE_BUNDLE=write make test-integration`: before comparing, `test_reproducible` then
replaces the committed `sample-*` folder and its `index.json` entry with what it exported.
"""

import gzip
import itertools
import json
import os
import re
import shutil
import time
from collections.abc import Iterator
from dataclasses import dataclass, replace
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any, cast

import pytest
import yaml
from sqlalchemy import Engine

from pricing_demo.application.ports.clock import Clock
from pricing_demo.domain.play_bundle import BundleIndex, DayFile, Days, Manifest, TravellerStop
from pricing_demo.domain.play_export import updated_index
from pricing_demo.infrastructure.config.settings import DEMO_DIR, Settings
from pricing_demo.infrastructure.fakes.clock import FixedClock
from pricing_demo.infrastructure.fakes.package_fingerprints import FAKE_FINGERPRINT
from pricing_demo.infrastructure.persistence.engine import create_db_engine
from pricing_demo.infrastructure.persistence.fake_settings import PostgresFakeSettings
from pricing_demo.infrastructure.persistence.package_fingerprints import (
    PostgresPackageFingerprints,
)
from pricing_demo.infrastructure.play_bundle.schema import dump_document, parse_document
from pricing_demo.infrastructure.play_sets.runs_report import write_runs_report
from pricing_demo.worker import main as worker_main
from tests.integration.test_play_data import SETS, Rig, compose
from tests.support.database import migrate_to_head, require_database_url, reset_schema
from tests.support.runs import T0

pytestmark = pytest.mark.integration

PUBLIC_PLAY = DEMO_DIR / "web" / "public" / "play"
SET_ID = "sample"
INDEX = "index.json"
# A test switch of this module only, not application configuration.
WRITE_SWITCH = "PLAY_SAMPLE_BUNDLE"
# The lead session's decision 5 (story p2-4): what a visitor downloads counts. The bundle is
# served gzip-compressed (`web/nginx.conf`, location `/play/`), so the caps are on gzip level 6,
# with the raw size capped only against runaway growth (ARCHITECTURE.md § 5.3 expects about
# 0.4 MB of JSON per stored day before compression; the sample has 58 days).
RAW_CAP_BYTES = 16_000_000
GZIP_CAP_BYTES = 1_000_000
FIRST_PAINT = ("manifest.json", "city.json", "days.json")
FIRST_PAINT_GZIP_CAP_BYTES = 100_000
GZIP_LEVEL = 6
# The lead session's decision (story p2-4): 54 cells and 2 extra days over 13 steps take 175 s
# of play-data on the fake adapters before the export, so AC7's cap is 300 s, not 180 s.
TIME_CAP_S = 300.0
# The lead session's decision (story p2-4, replacing `carry_bikes` here): under `chained-stock`
# the fake city must return the bikes its bike + PT trips take (`bikes_returned`), or the stock
# drains by 0800 and no traveller's pair exists; and the rule weighs the price a little (both
# weights above 0) so that d1 and d2 change the day's bike + PT share. 0.02 is the price weight
# that carries bike + PT in the most steps of `model-default` among those that give a pair at
# the traveller stop and a share that the board changes (search in the story's report).
STAGED: dict[str, object] = {
    "bikes_returned": True,
    "simulation_rule": {"price_weight": 0.02, "time_weight": 0.98, "version": 1},
}
# The steps of `model-default` with a carried bike + PT trip under `STAGED` (wanted: 8 or more).
MODEL_DEFAULT_STEPS_WITH_BIKE = 13
UUID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")
GIT_COMMIT = re.compile(r"[0-9a-f]{40}")


@dataclass
class Stored:
    rig: Rig
    play_data_s: float


def kind_of(name: str) -> str:
    return "day.json" if name.startswith("day-") else name


def committed() -> Path:
    folders = sorted(path for path in PUBLIC_PLAY.glob(f"{SET_ID}-*") if path.is_dir())
    assert len(folders) == 1, (
        f"expected exactly one {SET_ID}-* folder under {PUBLIC_PLAY}, found "
        f"{[folder.name for folder in folders]}: run PLAY_SAMPLE_BUNDLE=write make test-integration"
    )
    return folders[0]


def files_of(folder: Path) -> dict[str, bytes]:
    return {path.name: path.read_bytes() for path in sorted(folder.iterdir()) if path.is_file()}


def blank_exported_at(kind: str, text: str) -> str:
    """The document re-dumped with its export time blanked (the manifest's, or each index
    entry's), the one value two exports of the same stored days may differ in."""
    document = parse_document(kind, text)
    if kind == "manifest.json":
        return dump_document(replace(cast(Manifest, document), exported_at=""))
    if kind == INDEX:
        index = cast(BundleIndex, document)
        bundles = tuple(replace(entry, exported_at="") for entry in index.bundles)
        return dump_document(replace(index, bundles=bundles))
    return text


@pytest.fixture(scope="module")
def stored(tmp_path_factory: pytest.TempPathFactory) -> Iterator[Stored]:
    """The sample's days stored once by `play-data`'s use case; the run is long, and both
    reproduction tests read it. A later function-scoped database fixture resets the schema."""
    url = require_database_url(os.environ)
    with pytest.MonkeyPatch.context() as patch:
        patch.setenv("PRICING_DEMO_DATABASE_URL", url)
        engine: Engine = create_db_engine(url)
        try:
            reset_schema(engine)
            migrate_to_head()
            rig = compose(engine, tmp_path_factory.mktemp(SET_ID))
            PostgresFakeSettings(rig.engine).set_pricing_model(STAGED)
            shutil.copy(SETS / f"{SET_ID}.yaml", rig.sets_dir / f"{SET_ID}.yaml")
            started = time.monotonic()
            report = rig.use_case.execute(SET_ID)
            play_data_s = time.monotonic() - started
            assert [(day.day_id, day.state) for day in report.days] == [
                (day.day_id, "succeeded") for day in report.days
            ]
            write_runs_report(rig.out_dir, report)
            yield Stored(rig, play_data_s)
        finally:
            engine.dispose()


def export_into(rig: Rig, root: Path, clock: Clock | None = None) -> Path:
    """`play-export sample` into `root`, composed as `worker/main.py` composes it; with a clock,
    that clock instead of the system's. Returns the bundle folder."""
    with pytest.MonkeyPatch.context() as patch:
        if clock is not None:
            given = clock
            patch.setattr(worker_main, "SystemClock", lambda: given)
        exporter = worker_main.build_export_play_set(
            Settings(), rig.engine, rig.sets_dir, root, rig.out_dir
        )
        return Path(exporter.execute(SET_ID).path)


def write_committed(exported_root: Path, folder: Path) -> None:
    """Write mode: the exported folder replaces every committed `sample-*` folder, and its index
    entry replaces their entries in the committed `index.json`."""
    for old in PUBLIC_PLAY.glob(f"{SET_ID}-*"):
        shutil.rmtree(old)
    PUBLIC_PLAY.mkdir(parents=True, exist_ok=True)
    shutil.copytree(folder, PUBLIC_PLAY / folder.name)
    exported = cast(
        BundleIndex, parse_document(INDEX, (exported_root / INDEX).read_text(encoding="utf-8"))
    )
    entry = next(item for item in exported.bundles if item.id == folder.name)
    path = PUBLIC_PLAY / INDEX
    kept: BundleIndex | None = None
    if path.is_file():
        index = cast(BundleIndex, parse_document(INDEX, path.read_text(encoding="utf-8")))
        others = tuple(item for item in index.bundles if not item.id.startswith(f"{SET_ID}-"))
        if others:
            kept = replace(index, default=others[0].id, bundles=others)
    path.write_text(dump_document(updated_index(kept, entry)) + "\n", encoding="utf-8")


def test_reproducible(stored: Stored, tmp_path: Path) -> None:
    root = tmp_path / "play"
    started = time.monotonic()
    folder = export_into(stored.rig, root)
    export_s = time.monotonic() - started
    if os.environ.get(WRITE_SWITCH) == "write":
        write_committed(root, folder)

    expected = committed()

    assert folder.name == expected.name
    ours, theirs = files_of(folder), files_of(expected)
    assert sorted(ours) == sorted(theirs)
    for name in sorted(ours):
        if name == "manifest.json":
            assert blank_exported_at(name, ours[name].decode()) == blank_exported_at(
                name, theirs[name].decode()
            )
        else:
            assert ours[name] == theirs[name], f"{name} differs from the committed file"
    measured = stored.play_data_s + export_s
    assert measured < TIME_CAP_S, (
        f"play-data {stored.play_data_s:.1f} s + export {export_s:.1f} s = {measured:.1f} s"
    )


def test_shape() -> None:
    folder = committed()
    document = yaml.safe_load((SETS / f"{SET_ID}.yaml").read_text(encoding="utf-8"))
    manifest = cast(
        Manifest,
        parse_document("manifest.json", (folder / "manifest.json").read_text(encoding="utf-8")),
    )
    index = cast(BundleIndex, parse_document(INDEX, (PUBLIC_PLAY / INDEX).read_text("utf-8")))

    assert (manifest.data, manifest.set, manifest.bundle_id) == ("sample", SET_ID, folder.name)
    decisions = [
        decision for decision in document["board"]["decisions"] if len(decision["options"]) > 1
    ]
    expected_cells = {
        tuple(
            (decision["id"], option["id"])
            for decision, option in zip(decisions, options, strict=True)
        )
        for options in itertools.product(*(decision["options"] for decision in decisions))
    }
    cells = {tuple(sorted(cell.options.items())) for cell in manifest.board.cells}
    assert len(manifest.board.cells) == 54 == len(expected_cells)
    assert cells == {tuple(sorted(cell)) for cell in expected_cells}
    day = document["day"]
    first = datetime.strptime(day["from"], "%H%M")
    last = datetime.strptime(day["to"], "%H%M")
    count = int((last - first) / timedelta(minutes=day["every"])) + 1
    steps = tuple(
        (first + timedelta(minutes=day["every"] * index)).strftime("%H%M") for index in range(count)
    )
    assert manifest.steps == steps
    assert len(steps) == 13 == manifest.day_length_steps
    assert (steps[0], steps[-1]) == ("0600", "1800")
    assert sorted(stop.kind for stop in manifest.stops) == ["evening", "quiet", "traveller"]
    assert [extra.id for extra in manifest.extra_days] == ["model-default", "city-parking-5"]
    assert manifest.reference_day_id == "model-default"
    # The index's default is the sample until a bundle computed on real data is committed
    # beside it: then it is the newest computed scenario-1 bundle (`updated_index`), and the
    # sample stays in the index.
    computed = [item for item in index.bundles if (item.data, item.scenario) == ("computed", 1)]
    newest = max(computed, key=lambda item: (item.exported_at, item.id), default=None)
    assert index.default == (folder.name if newest is None else newest.id)
    (entry,) = [item for item in index.bundles if item.id == folder.name]
    assert (entry.data, entry.set, entry.scenario) == ("sample", SET_ID, 1)

    # The traveller's pair (p2-2's rule): a pair at the traveller stop, with a carried bike + PT
    # trip at that step in at least one stored day.
    (traveller,) = [stop for stop in manifest.stops if stop.kind == "traveller"]
    assert isinstance(traveller, TravellerStop)
    pair = traveller.pair
    assert pair.origin_hub != pair.destination_hub
    at = steps.index(traveller.time)
    carried_on_pair = [
        path.name
        for path in sorted(folder.glob("day-*.json"))
        if (step := cast(DayFile, parse_document("day.json", path.read_text("utf-8"))).steps[at])
        is not None
        for item in step.pairs
        if (item.origin_hub, item.destination_hub) == (pair.origin_hub, pair.destination_hub)
        for offer in item.offers
        if offer.status == "carried"
    ]
    assert carried_on_pair, f"no stored day carries bike + PT on {pair} at {traveller.time}"

    # The day's bike + PT share differs across the 54 cells, and d1 or d2 changes it.
    days = cast(Days, parse_document("days.json", (folder / "days.json").read_text("utf-8"))).days
    share = {
        cell.day_id: days[cell.day_id].totals.share_of_100.pt_bike.value
        for cell in manifest.board.cells
    }
    assert len(set(share.values())) > 1, f"the share is {set(share.values())} in every cell"

    def changes(decision: str) -> bool:
        by_others: dict[tuple[tuple[str, str], ...], set[float | int | None]] = {}
        for cell in manifest.board.cells:
            others = tuple(sorted((k, v) for k, v in cell.options.items() if k != decision))
            by_others.setdefault(others, set()).add(share[cell.day_id])
        return any(len(values) > 1 for values in by_others.values())

    assert changes("d1") or changes("d2")

    # `model-default` carries bike + PT in the steps the staging reaches.
    reference = days[manifest.reference_day_id]
    with_bike = [
        step.time for step in reference.steps if step is not None and step.travellers.pt_bike.value
    ]
    assert len(with_bike) == MODEL_DEFAULT_STEPS_WITH_BIKE, with_bike


def test_size() -> None:
    folder = committed()
    for path in sorted(PUBLIC_PLAY.rglob("*.json")):
        text = path.read_text(encoding="utf-8")
        assert text == dump_document(parse_document(kind_of(path.name), text)) + "\n", (
            f"{path.relative_to(PUBLIC_PLAY)} is not compact, sorted JSON with one newline"
        )
    files = files_of(folder)
    raw = sum(len(data) for data in files.values())
    zipped = {name: gzipped_size(data) for name, data in files.items()}
    total = sum(zipped.values())
    first_paint = sum(zipped[name] for name in FIRST_PAINT)
    measured = f"{folder.name}: raw {raw} bytes, gzip {total}, first paint gzip {first_paint}"
    assert raw < RAW_CAP_BYTES, f"{measured}; raw cap {RAW_CAP_BYTES}"
    assert total < GZIP_CAP_BYTES, f"{measured}; gzip cap {GZIP_CAP_BYTES}"
    assert first_paint < FIRST_PAINT_GZIP_CAP_BYTES, (
        f"{measured}; first paint cap {FIRST_PAINT_GZIP_CAP_BYTES}"
    )


def gzipped_size(data: bytes) -> int:
    """The bytes a visitor receives for a file served with gzip level 6
    (`gzip_comp_level 6` in `web/nginx.conf`)."""
    return len(gzip.compress(data, compresslevel=GZIP_LEVEL, mtime=0))


def strings_of(value: Any) -> Iterator[str]:
    if isinstance(value, str):
        yield value
    elif isinstance(value, dict):
        for key, item in value.items():
            yield from strings_of(key)
            yield from strings_of(item)
    elif isinstance(value, list):
        for item in value:
            yield from strings_of(item)


def test_reproducible_across_commits(stored: Stored, tmp_path: Path) -> None:
    rig = stored.rig
    first = export_into(rig, tmp_path / "first", FixedClock(T0))
    later = T0 + timedelta(days=1)
    newer = replace(FAKE_FINGERPRINT, fingerprint="1" * 64, git_commit="1" * 40)
    fingerprints = PostgresPackageFingerprints(rig.engine)
    fingerprints.record(newer, later)
    assert fingerprints.latest() == newer

    second = export_into(rig, tmp_path / "second", FixedClock(later))

    assert first.name == second.name
    ours, theirs = files_of(first), files_of(second)
    assert sorted(ours) == sorted(theirs)
    for name in sorted(ours):
        kind = kind_of(name)
        assert blank_exported_at(kind, ours[name].decode()) == blank_exported_at(
            kind, theirs[name].decode()
        ), f"{name} differs between the two exports"
    first_index = (tmp_path / "first" / INDEX).read_text(encoding="utf-8")
    second_index = (tmp_path / "second" / INDEX).read_text(encoding="utf-8")
    assert first_index != second_index
    assert blank_exported_at(INDEX, first_index) == blank_exported_at(INDEX, second_index)

    ids = {
        str(row[0])
        for table in ("city_instances", "instance_versions", "pricing_versions", "runs")
        for row in rig.rows(f"SELECT id FROM {table}")
    }
    assert ids
    for path in sorted(PUBLIC_PLAY.rglob("*.json")):
        for value in strings_of(json.loads(path.read_text(encoding="utf-8"))):
            assert not UUID.fullmatch(value), f"{path.name}: {value} is a UUID"
            assert not GIT_COMMIT.fullmatch(value), f"{path.name}: {value} is a git commit"
            assert value not in ids, f"{path.name}: {value} is a database id"
