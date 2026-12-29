"""The Play sets as committed YAML files, one `{set}.yaml` per set (PA-16)."""

import hashlib
import re
from collections.abc import Hashable
from pathlib import Path

import yaml

from pricing_demo.domain.play_sets import (
    PlaySet,
    PlaySetNotFound,
    PlaySetRefused,
    play_set_from_mapping,
)

# A set id is also a file name: nothing else reaches the file system (no path traversal).
_SET_ID = re.compile(r"[a-z0-9-]+")


class _DuplicateKey(yaml.YAMLError):
    def __init__(self, key: object, line: int) -> None:
        self.key = key
        self.line = line
        super().__init__(f"the key {key!r} appears twice in a map (line {line})")


class _Loader(yaml.SafeLoader):
    """`safe_load`, except that a key repeated in one map is refused: PyYAML would keep the
    last value silently."""


def _unique_key_mapping(loader: yaml.SafeLoader, node: yaml.MappingNode) -> dict[object, object]:
    seen: set[object] = set()
    for key_node, _ in node.value:
        if key_node.tag == "tag:yaml.org,2002:merge":
            continue
        key = loader.construct_object(key_node)
        if isinstance(key, Hashable):
            if key in seen:
                raise _DuplicateKey(key, key_node.start_mark.line + 1)
            seen.add(key)
    return loader.construct_mapping(node)


_Loader.add_constructor(yaml.resolver.BaseResolver.DEFAULT_MAPPING_TAG, _unique_key_mapping)


class YamlPlaySets:
    def __init__(self, directory: Path) -> None:
        self._directory = directory

    def _path(self, set_id: str) -> Path:
        if not _SET_ID.fullmatch(set_id):
            raise PlaySetNotFound(set_id)
        path = self._directory / f"{set_id}.yaml"
        if not path.is_file():
            raise PlaySetNotFound(set_id)
        return path

    def file_sha256(self, set_id: str) -> str:
        return hashlib.sha256(self._path(set_id).read_bytes()).hexdigest()

    def load(self, set_id: str) -> PlaySet:
        path = self._path(set_id)
        try:
            document = yaml.load(path.read_text(encoding="utf-8"), Loader=_Loader)
        except _DuplicateKey as error:
            raise PlaySetRefused(
                set_id,
                "(document)",
                error.key,
                f"the key appears twice in a map (line {error.line})",
            ) from error
        except (yaml.YAMLError, UnicodeDecodeError) as error:
            raise PlaySetRefused(set_id, "(document)", None, "it is not UTF-8 YAML") from error
        if not isinstance(document, dict):
            raise PlaySetRefused(set_id, "(document)", document, "it is not a map")
        return play_set_from_mapping(document, set_id)
