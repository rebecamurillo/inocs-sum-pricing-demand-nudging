"""The PlaySets port: one suite, run against the YAML files adapter and the in-memory fake."""

import copy
import shutil
from pathlib import Path
from typing import Any

import pytest
import yaml

from pricing_demo.application.ports.play_sets import PlaySets
from pricing_demo.domain.play_sets import PlaySetNotFound, PlaySetRefused
from pricing_demo.infrastructure.fakes.play_sets import InMemoryPlaySets
from pricing_demo.infrastructure.play_sets.yaml_files import YamlPlaySets

SETS = Path(__file__).resolve().parents[3] / "play" / "sets"


def fixture_document() -> dict[str, Any]:
    document = yaml.safe_load((SETS / "fixture.yaml").read_text(encoding="utf-8"))
    assert isinstance(document, dict)
    return document


def misnamed_document() -> dict[str, Any]:
    document = copy.deepcopy(fixture_document())
    document["set"] = "fixture"
    return document


@pytest.fixture(params=["yaml", "memory"])
def source(request: pytest.FixtureRequest, tmp_path: Path) -> PlaySets:
    if request.param == "yaml":
        shutil.copy(SETS / "fixture.yaml", tmp_path / "fixture.yaml")
        (tmp_path / "misnamed.yaml").write_text(
            yaml.safe_dump(misnamed_document()), encoding="utf-8"
        )
        return YamlPlaySets(tmp_path)
    return InMemoryPlaySets({"fixture": fixture_document(), "misnamed": misnamed_document()})


def test_both_sources_load_the_same_play_set(source: PlaySets) -> None:
    expected = InMemoryPlaySets({"fixture": fixture_document()}).load("fixture")

    play_set = source.load("fixture")

    assert play_set == expected
    assert play_set.id == "fixture"


def test_an_unknown_set_is_not_found(source: PlaySets) -> None:
    with pytest.raises(PlaySetNotFound) as caught:
        source.load("nothing")

    assert caught.value.set_id == "nothing"


def test_a_set_named_otherwise_than_its_id_is_refused(source: PlaySets) -> None:
    with pytest.raises(PlaySetRefused) as caught:
        source.load("misnamed")

    assert (caught.value.field, caught.value.value) == ("set", "fixture")


def test_the_file_hash_is_a_stable_sha256(source: PlaySets) -> None:
    first = source.file_sha256("fixture")

    assert first == source.file_sha256("fixture")
    assert len(first) == 64
    int(first, 16)
    with pytest.raises(PlaySetNotFound):
        source.file_sha256("nothing")
