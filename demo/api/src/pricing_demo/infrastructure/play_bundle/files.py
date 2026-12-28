"""The Play bundles as files: `{bundle root}/{bundle_id}/` and `{bundle root}/index.json`, and
the `runs.json` of a `play-data` call under the play-data root (stories p2-2 and p2-3).

Nothing is written outside the bundle root. A bundle is written into a temporary sibling folder
and renamed into place, so a reader never sees half a bundle.
"""

import json
import re
import shutil
import tempfile
from collections.abc import Mapping
from pathlib import Path
from typing import cast

from pricing_demo.domain.play_bundle import BundleIndex, PlayBundle, PlayBundleRefused
from pricing_demo.domain.play_bundle_size import FileSize, file_size
from pricing_demo.infrastructure.play_bundle.schema import dump_document, parse_document
from pricing_demo.infrastructure.play_sets.runs_report import RUNS_REPORT

INDEX = "index.json"
# A day id becomes part of a file name: nothing else may reach the file system.
_DAY_ID = re.compile(r"[a-z0-9]+(-[a-z0-9_]+)*")
_BUNDLE_ID = re.compile(r"[a-z0-9-]+")


class FilePlayBundles:
    def __init__(self, bundle_root: Path, play_data_root: Path) -> None:
        self._bundle_root = bundle_root
        self._play_data_root = play_data_root

    def read_runs_report(self, set_id: str) -> Mapping[str, object] | None:
        path = self._play_data_root / set_id / RUNS_REPORT
        if not path.is_file():
            return None
        try:
            document = json.loads(path.read_text(encoding="utf-8"))
        except (ValueError, UnicodeDecodeError):
            return {}
        return cast(Mapping[str, object], document) if isinstance(document, dict) else {}

    def write_bundle(self, bundle: PlayBundle) -> str:
        bundle_id = bundle.manifest.bundle_id
        if not _BUNDLE_ID.fullmatch(bundle_id):
            raise PlayBundleRefused("manifest.json", "bundle_id", bundle_id, "not a folder name")
        documents = {
            "manifest.json": dump_document(bundle.manifest),
            "city.json": dump_document(bundle.city),
            "days.json": dump_document(bundle.days),
            "pairs.json": dump_document(bundle.pairs),
            "geometry.json": dump_document(bundle.geometry),
            "who-pays.json": dump_document(bundle.who_pays),
        }
        for day_id, day_file in bundle.day_files.items():
            if not _DAY_ID.fullmatch(day_id):
                raise PlayBundleRefused("days.json", "days", day_id, "not a file name")
            documents[f"day-{day_id}.json"] = dump_document(day_file)
        self._bundle_root.mkdir(parents=True, exist_ok=True)
        target = self._bundle_root / bundle_id
        staging = Path(tempfile.mkdtemp(prefix=f".{bundle_id}.", dir=self._bundle_root))
        try:
            for name, text in documents.items():
                (staging / name).write_text(text + "\n", encoding="utf-8")
            if target.exists():
                shutil.rmtree(target)
            staging.rename(target)
        except BaseException:
            shutil.rmtree(staging, ignore_errors=True)
            raise
        return str(target)

    def file_sizes(self, bundle_id: str) -> Mapping[str, FileSize]:
        if not _BUNDLE_ID.fullmatch(bundle_id):
            raise PlayBundleRefused("manifest.json", "bundle_id", bundle_id, "not a folder name")
        folder = self._bundle_root / bundle_id
        # One file in memory at a time: a real bundle may weigh hundreds of megabytes.
        return {
            path.name: file_size(path.read_bytes())
            for path in sorted(folder.iterdir())
            if path.is_file()
        }

    def read_index(self) -> BundleIndex | None:
        path = self._bundle_root / INDEX
        if not path.is_file():
            return None
        return cast(BundleIndex, parse_document(INDEX, path.read_text(encoding="utf-8")))

    def write_index(self, index: BundleIndex) -> None:
        self._bundle_root.mkdir(parents=True, exist_ok=True)
        path = self._bundle_root / INDEX
        staging = path.with_name(f".{INDEX}.tmp")
        staging.write_text(dump_document(index) + "\n", encoding="utf-8")
        staging.replace(path)
