"""`play-export` end to end on PostgreSQL: `play-data` stores the fixture's days through the rig
of `test_play_data.py`, then the export reads them and writes the bundle's core files under a
temporary bundle root (CAP-2, story p2-2)."""

import hashlib
import json
from datetime import timedelta
from pathlib import Path
from typing import Any, cast

import pytest
from sqlalchemy import Engine

from pricing_demo.application.start_stocks import PreviousSlotMissing
from pricing_demo.application.use_cases.export_play_set import ExportPlaySet, ExportResult
from pricing_demo.domain.errors import DomainError
from pricing_demo.domain.play_bundle import (
    BundleIndex,
    City,
    DayFile,
    Days,
    Geometry,
    Manifest,
    Pairs,
    PlayBundle,
    TravellerStop,
    WhoPays,
    check_bundle,
)
from pricing_demo.domain.play_export import (
    PlayDayNotStored,
    PlayRunsReportMissing,
    PlaySlotNotReadable,
)
from pricing_demo.infrastructure.config.settings import DEMO_DIR, Settings
from pricing_demo.infrastructure.fakes.city_datasets import fake_city_dataset
from pricing_demo.infrastructure.play_bundle.schema import parse_document
from pricing_demo.worker import main as worker_main
from tests.integration.test_play_data import (
    CELL_0,
    DATASET,
    NEWER,
    Document,
    Rig,
    carry_bikes,
    compose,
)
from tests.support.runs import T0

pytestmark = pytest.mark.integration

DAY_IDS = [CELL_0, "d1-8_d2-0p5_d3-yes_d4-3", "model-default", "flat"]
PUBLIC_PLAY = DEMO_DIR / "web" / "public" / "play"
PLAY_OUT = DEMO_DIR / "play" / "out"


@pytest.fixture
def rig(migrated_database: Engine, tmp_path: Path) -> Rig:
    composed = compose(migrated_database, tmp_path)
    carry_bikes(composed)
    return composed


def exporter(rig: Rig, bundle_root: Path, play_data_root: Path | None = None) -> ExportPlaySet:
    return worker_main.build_export_play_set(
        Settings(), rig.engine, rig.sets_dir, bundle_root, play_data_root or rig.out_dir
    )


def export(rig: Rig, bundle_root: Path, play_data_root: Path | None = None) -> ExportResult:
    return exporter(rig, bundle_root, play_data_root).execute("fixture")


def stored(rig: Rig) -> None:
    _, code, _ = rig.run()
    assert code == 0


def snapshot(folder: Path) -> dict[str, str] | None:
    """Each file under the folder by relative path, with the sha256 of its bytes; None when
    the folder does not exist."""
    if not folder.exists():
        return None
    return {
        str(path.relative_to(folder)): hashlib.sha256(path.read_bytes()).hexdigest()
        for path in sorted(folder.rglob("*"))
        if path.is_file()
    }


def read(folder: Path, name: str, kind: str | None = None) -> Any:
    return parse_document(kind or name, (folder / name).read_text(encoding="utf-8"))


def test_files_written(rig: Rig, tmp_path: Path) -> None:
    stored(rig)
    root = tmp_path / "play"

    result = export(rig, root)

    folder = Path(result.path)
    assert folder == root / result.bundle_id
    assert result.bundle_id.startswith("fixture-")
    names = sorted(path.name for path in folder.iterdir())
    assert names == sorted(
        [
            "manifest.json",
            "city.json",
            "days.json",
            *(f"day-{day}.json" for day in DAY_IDS),
            "pairs.json",
            "geometry.json",
            "who-pays.json",
        ]
    )
    manifest = cast(Manifest, read(folder, "manifest.json"))
    days = cast(Days, read(folder, "days.json"))
    day_files = {day: cast(DayFile, read(folder, f"day-{day}.json", "day.json")) for day in DAY_IDS}
    check_bundle(
        PlayBundle(
            manifest,
            cast(City, read(folder, "city.json")),
            days,
            day_files,
            cast(Pairs, read(folder, "pairs.json")),
            cast(Geometry, read(folder, "geometry.json")),
            cast(WhoPays, read(folder, "who-pays.json")),
        )
    )
    assert manifest.bundle_id == result.bundle_id
    assert (manifest.set, manifest.data, manifest.reference_day_id) == (
        "fixture",
        "sample",
        "model-default",
    )
    assert manifest.steps == ("0800", "0900")
    # The files are written with sorted keys.
    assert sorted(days.days) == sorted(DAY_IDS)
    assert {day.flat_day_id for day in days.days.values() if day.kind != "flat"} == {"flat"}
    # Two steps: the traveller stop at 0800 and the quiet stop at 0900; no evening step.
    assert [(stop.kind, stop.time) for stop in manifest.stops] == [
        ("traveller", "0800"),
        ("quiet", "0900"),
    ]
    traveller = manifest.stops[0]
    assert isinstance(traveller, TravellerStop)
    assert set(traveller.inputs) == set(DAY_IDS)
    for day in days.days.values():
        assert all(step is not None for step in day.steps)
        assert day.totals.riders_of_100.value == day.totals.share_of_100.pt_bike.value
    index = cast(BundleIndex, read(root, "index.json"))
    assert index.default == result.bundle_id
    assert [entry.id for entry in index.bundles] == [result.bundle_id]
    assert not [path for path in root.iterdir() if path.name.startswith(".")]

    # The same stored days again: the same bundle, its folder replaced, one index entry.
    again = export(rig, root)
    assert again.bundle_id == result.bundle_id
    assert len(cast(BundleIndex, read(root, "index.json")).bundles) == 1


def test_writes_only_under_given_root(rig: Rig, tmp_path: Path) -> None:
    before = (snapshot(PUBLIC_PLAY), snapshot(PLAY_OUT))
    stored(rig)
    root = tmp_path / "bundles"
    outside = snapshot(tmp_path)
    assert outside is not None

    export(rig, root)

    assert (snapshot(PUBLIC_PLAY), snapshot(PLAY_OUT)) == before
    after = snapshot(tmp_path)
    assert after is not None
    changed = {name for name in after if outside.get(name) != after[name]}
    assert changed
    assert all(name.startswith("bundles/") for name in changed)
    assert set(outside) <= set(after)


def test_reads_current_inputs_hash_only(rig: Rig, tmp_path: Path) -> None:
    # The set file as `rig.change` writes it, so that its hash (in the provenance) is the same
    # when the original values are written back below.
    original = rig.document()
    rig.change(lambda document: None)
    stored(rig)
    first = export(rig, tmp_path / "first")

    def raise_the_fare(document: Document) -> None:
        document["fixed_goals"]["pt_fare_chf"] = 2.5

    # Decoys: the same days with another fare, stored under other names.
    rig.change(raise_the_fare)
    stored(rig)
    decoy = export(rig, tmp_path / "decoy")
    assert decoy.bundle_id != first.bundle_id
    rig.change(lambda document: document.update(original))
    stored(rig)

    again = export(rig, tmp_path / "again")

    assert again.bundle_id == first.bundle_id

    # Inputs no version is stored under: the export names the first such day.
    rig.change(lambda document: document["fixed_goals"].update(cost_bike_chf=0.9))
    with pytest.raises(PlayDayNotStored) as caught:
        export(rig, tmp_path / "missing")
    assert caught.value.day_id == CELL_0
    assert CELL_0 in str(caught.value)
    assert not (tmp_path / "missing" / "index.json").exists()


def test_dataset_id_from_runs_json(rig: Rig, tmp_path: Path) -> None:
    stored(rig)
    first = export(rig, tmp_path / "first")

    # A newer data set: `latest` would name it, and nothing is built on it.
    rig.datasets.add(fake_city_dataset(NEWER, T0 + timedelta(days=5)))
    again = export(rig, tmp_path / "again")

    assert again.bundle_id == first.bundle_id
    runs = rig.out_dir / "fixture" / "runs.json"
    assert json.loads(runs.read_text(encoding="utf-8"))["dataset_id"] == DATASET

    document = json.loads(runs.read_text(encoding="utf-8"))
    del document["dataset_id"]
    runs.write_text(json.dumps(document), encoding="utf-8")
    with pytest.raises(PlayRunsReportMissing) as caught:
        export(rig, tmp_path / "no-key")
    assert caught.value.set_id == "fixture"
    assert "dataset_id" in caught.value.reason

    runs.unlink()
    with pytest.raises(PlayRunsReportMissing) as missing:
        export(rig, tmp_path / "no-file")
    assert missing.value.set_id == "fixture"
    assert "fixture" in str(missing.value)
    assert not (tmp_path / "no-file").exists()


def test_runs_json_under_given_root(rig: Rig, tmp_path: Path) -> None:
    before = snapshot(PLAY_OUT)
    stored(rig)
    other_root = tmp_path / "elsewhere"
    (other_root / "fixture").mkdir(parents=True)
    runs = (rig.out_dir / "fixture" / "runs.json").read_text(encoding="utf-8")
    (other_root / "fixture" / "runs.json").write_text(runs, encoding="utf-8")
    (rig.out_dir / "fixture" / "runs.json").unlink()

    result = export(rig, tmp_path / "play", play_data_root=other_root)

    assert Path(result.path).is_dir()
    with pytest.raises(PlayRunsReportMissing):
        export(rig, tmp_path / "play", play_data_root=rig.out_dir)
    assert snapshot(PLAY_OUT) == before


def test_the_export_measures_the_files_it_wrote(rig: Rig, tmp_path: Path) -> None:
    stored(rig)

    result = export(rig, tmp_path / "play")

    assert result.sizes is not None
    assert {name: size.raw for name, size in result.sizes.items()} == {
        path.name: path.stat().st_size for path in Path(result.path).iterdir()
    }
    assert all(size.gzip > 0 for size in result.sizes.values())


@pytest.mark.parametrize(
    ("damage", "reason"),
    [
        ("no_links", "no simulation under the model's prices and the flat price by one rule"),
        ("no_instance", "no stored instance"),
        ("no_simulation", "is not stored"),
        ("no_start_stock", "no start stock"),
    ],
)
def test_a_priced_slot_that_cannot_be_read_is_refused_in_one_line(
    rig: Rig, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, damage: str, reason: str
) -> None:
    stored(rig)
    made = exporter(rig, tmp_path / "play")
    # What a damaged store would answer for a slot that counts as priced.
    if damage == "no_links":
        monkeypatch.setattr(made._simulations, "linked_of", lambda version_id: [])
    elif damage == "no_instance":
        monkeypatch.setattr(made._artifacts, "links_of_slot", lambda slot_id: {})
    elif damage == "no_simulation":
        monkeypatch.setattr(made._simulations, "stored_of", lambda key: None)
    else:
        monkeypatch.setattr(
            made._start_stocks,
            "of",
            lambda version, slot_id, *rule: PreviousSlotMissing(slot_id, "the slot before"),
        )

    with pytest.raises(PlaySlotNotReadable) as caught:
        made.execute("fixture")

    refusal = caught.value
    assert isinstance(refusal, DomainError)
    assert refusal.slot_id.endswith(".0800")
    assert reason in refusal.reason
    assert str(refusal) == (
        f"The stored slot {refusal.slot_id} cannot be exported: {refusal.reason}."
    )
    assert "\n" not in str(refusal)
    assert not (tmp_path / "play").exists()
