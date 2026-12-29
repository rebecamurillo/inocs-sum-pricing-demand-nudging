"""The Play bundles as files: what `play-export` reads of `play-data` and writes under the bundle
root, and nowhere else (story p2-2)."""

import json
from dataclasses import replace
from pathlib import Path

import pytest

from pricing_demo.domain.play_bundle import PlayBundle, PlayBundleRefused
from pricing_demo.domain.play_bundle_size import file_size
from pricing_demo.domain.play_export import index_entry, updated_index
from pricing_demo.infrastructure.play_bundle.files import FilePlayBundles
from tests.unit.domain.test_play_export import a_set, all_days, bundle_of


def a_bundle() -> PlayBundle:
    play_set = a_set()
    return bundle_of(play_set, all_days(play_set))


def test_runs_json_is_read_from_the_play_data_root(tmp_path: Path) -> None:
    files = FilePlayBundles(tmp_path / "play", tmp_path / "out")
    assert files.read_runs_report("demo") is None

    (tmp_path / "out" / "demo").mkdir(parents=True)
    runs = tmp_path / "out" / "demo" / "runs.json"
    runs.write_text(json.dumps({"dataset_id": "geneva-2026-11-26"}), encoding="utf-8")
    assert files.read_runs_report("demo") == {"dataset_id": "geneva-2026-11-26"}

    runs.write_text("[1, 2]", encoding="utf-8")
    assert files.read_runs_report("demo") == {}
    runs.write_text("not json", encoding="utf-8")
    assert files.read_runs_report("demo") == {}


def test_a_bundle_is_written_into_its_folder_and_replaced(tmp_path: Path) -> None:
    root = tmp_path / "play"
    files = FilePlayBundles(root, tmp_path / "out")
    bundle = a_bundle()

    path = Path(files.write_bundle(bundle))

    assert path == root / bundle.manifest.bundle_id
    names = sorted(item.name for item in path.iterdir())
    assert names == sorted(
        [
            "manifest.json",
            "city.json",
            "days.json",
            *(f"day-{d}.json" for d in bundle.day_files),
            "pairs.json",
            "geometry.json",
            "who-pays.json",
        ]
    )
    (path / "stale.json").write_text("{}", encoding="utf-8")
    assert Path(files.write_bundle(bundle)) == path
    assert not (path / "stale.json").exists()
    assert sorted(item.name for item in root.iterdir()) == [bundle.manifest.bundle_id]
    assert not (tmp_path / "out").exists()


def test_a_day_id_that_is_not_a_file_name_is_refused(tmp_path: Path) -> None:
    root = tmp_path / "play"
    bundle = a_bundle()
    bad = replace(bundle, day_files={**bundle.day_files, "../escape": bundle.day_files["d1-0"]})

    with pytest.raises(PlayBundleRefused):
        FilePlayBundles(root, tmp_path / "out").write_bundle(bad)
    with pytest.raises(PlayBundleRefused):
        FilePlayBundles(root, tmp_path / "out").write_bundle(
            replace(bundle, manifest=replace(bundle.manifest, bundle_id="../up"))
        )

    assert not root.exists() or list(root.iterdir()) == []


def test_the_index_round_trips(tmp_path: Path) -> None:
    files = FilePlayBundles(tmp_path / "play", tmp_path / "out")
    assert files.read_index() is None
    index = updated_index(None, index_entry(a_bundle().manifest))

    files.write_index(index)

    assert files.read_index() == index
    assert sorted(item.name for item in (tmp_path / "play").iterdir()) == ["index.json"]


def test_the_sizes_of_a_written_bundle_are_those_of_its_files(tmp_path: Path) -> None:
    files = FilePlayBundles(tmp_path / "play", tmp_path / "out")
    bundle = a_bundle()
    folder = Path(files.write_bundle(bundle))
    files.write_index(updated_index(None, index_entry(bundle.manifest)))

    sizes = files.file_sizes(bundle.manifest.bundle_id)

    # The bundle's own files, not the index beside its folder.
    assert sizes == {path.name: file_size(path.read_bytes()) for path in folder.iterdir()}
    assert {"manifest.json", "city.json", "days.json", "pairs.json", "geometry.json"} <= set(sizes)
    assert sizes["manifest.json"].raw == (folder / "manifest.json").stat().st_size
    with pytest.raises(PlayBundleRefused):
        files.file_sizes("../up")
