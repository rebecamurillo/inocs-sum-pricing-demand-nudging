"""The Artifacts port: one suite, run against the fake and the PostgreSQL adapter."""

from collections.abc import Iterator

import pytest
from sqlalchemy import Engine

from pricing_demo.application.ports.artifacts import Artifact, Artifacts, StoredFile
from pricing_demo.domain.runs import StepName
from pricing_demo.infrastructure.fakes.artifacts import InMemoryArtifacts
from pricing_demo.infrastructure.fakes.package_fingerprints import FAKE_FINGERPRINT
from tests.support.runs import T0

FINGERPRINT = FAKE_FINGERPRINT.fingerprint
# The one slot of the pricing version `a.v1.A` (`insert_pricing_version`).
SLOT = "a.v1.A.0830"
OTHER_SLOT = "a.v1.B.0830"


@pytest.fixture(
    params=[
        pytest.param("fake", id="fake"),
        pytest.param("postgres", id="postgres", marks=pytest.mark.integration),
    ]
)
def store(request: pytest.FixtureRequest) -> Iterator[Artifacts]:
    if request.param == "fake":
        yield InMemoryArtifacts()
        return
    from pricing_demo.infrastructure.persistence.artifacts import PostgresArtifacts
    from pricing_demo.infrastructure.persistence.package_fingerprints import (
        PostgresPackageFingerprints,
    )
    from tests.support.instances import ensure_instance_versions
    from tests.support.pricing_versions import insert_pricing_version

    engine: Engine = request.getfixturevalue("migrated_database")
    PostgresPackageFingerprints(engine).record(FAKE_FINGERPRINT, T0)
    ensure_instance_versions(engine, ["a.v1", "a.v2"])
    for letter in "AB":
        insert_pricing_version(engine, "a.v1", letter)
    yield PostgresArtifacts(engine)


def artifact(key: str, step: StepName = StepName.AREA, path: str | None = None) -> Artifact:
    return Artifact(
        input_key=key,
        step=step,
        inputs={"step": step.value, "parameters": {"radius_m": 3000, "ratio": 0.5}},
        files=(
            StoredFile("stations.json", "ab" * 32, 120),
            StoredFile("hubs.geojson", "cd" * 32, 7),
        ),
        path=path or f"artifacts/{step.value}/{key}",
        package_fingerprint=FINGERPRINT,
        created_at=T0,
    )


def test_an_artefact_is_read_back_as_it_was_added(store: Artifacts) -> None:
    store.add(artifact("k1"))

    assert store.get("k1") == artifact("k1")


def test_an_unknown_key_has_no_artefact(store: Artifacts) -> None:
    assert store.get("nope") is None


def test_the_stored_keys_are_those_of_the_keys_that_have_an_artefact(store: Artifacts) -> None:
    store.add(artifact("k1"))
    store.add(artifact("k2", StepName.HUBS))

    assert store.stored_keys(["k1", "k3", "k2"]) == {"k1", "k2"}
    assert store.stored_keys([]) == set()
    assert store.stored_keys(["k3"]) == set()


def test_adding_a_key_that_is_stored_leaves_the_first_artefact(store: Artifacts) -> None:
    store.add(artifact("k1", path="first"))

    store.add(artifact("k1", path="second"))

    stored = store.get("k1")
    assert stored is not None
    assert stored.path == "first"


def test_a_link_names_the_artefact_of_a_step_of_a_version(store: Artifacts) -> None:
    store.add(artifact("k1"))
    store.add(artifact("k3", StepName.ROUTES))

    store.link("a.v1", StepName.AREA, "k1")
    store.link("a.v1", StepName.ROUTES, "k3")

    assert store.links_of("a.v1") == {StepName.AREA: "k1", StepName.ROUTES: "k3"}
    assert store.links_of("a.v2") == {}


def test_a_new_link_replaces_the_artefact_of_the_step(
    store: Artifacts,
) -> None:
    for key, step in (
        ("k1", StepName.AREA),
        ("k2", StepName.AREA),
        ("k3", StepName.ROUTES),
        ("k4", StepName.ROUTES),
    ):
        store.add(artifact(key, step))
    store.link("a.v1", StepName.AREA, "k1")
    store.link("a.v1", StepName.ROUTES, "k3")

    store.link("a.v1", StepName.AREA, "k2")
    store.link("a.v1", StepName.ROUTES, "k4")

    assert store.links_of("a.v1") == {StepName.AREA: "k2", StepName.ROUTES: "k4"}


def test_unlinking_removes_the_versions_links_of_those_steps_only(store: Artifacts) -> None:
    for key, step in (
        ("k1", StepName.AREA),
        ("k2", StepName.HUBS),
        ("k3", StepName.ROUTES),
        ("k4", StepName.TRAVELLERS_AND_BIKES),
    ):
        store.add(artifact(key, step))
        store.link("a.v1", step, key)
        store.link("a.v2", step, key)

    store.unlink("a.v1", [StepName.ROUTES, StepName.TRAVELLERS_AND_BIKES])
    # A second call finds nothing to remove.
    store.unlink("a.v1", [StepName.ROUTES, StepName.TRAVELLERS_AND_BIKES])
    store.unlink("a.v1", [])

    assert store.links_of("a.v1") == {StepName.AREA: "k1", StepName.HUBS: "k2"}
    assert len(store.links_of("a.v2")) == 4
    # The artefacts stay stored.
    assert store.stored_keys(["k1", "k2", "k3", "k4"]) == {"k1", "k2", "k3", "k4"}


def test_two_versions_link_the_same_artefact(store: Artifacts) -> None:
    store.add(artifact("k1"))

    store.link("a.v1", StepName.AREA, "k1")
    store.link("a.v2", StepName.AREA, "k1")

    assert store.links_of("a.v1") == store.links_of("a.v2") == {StepName.AREA: "k1"}


def test_an_artefact_no_version_links_is_unreferenced(store: Artifacts) -> None:
    store.add(artifact("k1"))
    store.add(artifact("k2", StepName.HUBS))
    store.add(artifact("k3", StepName.ROUTES))
    store.link("a.v1", StepName.AREA, "k1")
    store.link("a.v2", StepName.HUBS, "k2")

    assert [item.input_key for item in store.unreferenced()] == ["k3"]


def test_removing_an_unreferenced_artefact_deletes_it(store: Artifacts) -> None:
    store.add(artifact("k1"))

    assert store.remove("k1") is True

    assert store.get("k1") is None
    assert store.remove("k1") is False


def test_an_artefact_a_version_links_is_not_removed(store: Artifacts) -> None:
    store.add(artifact("k1"))
    store.link("a.v1", StepName.AREA, "k1")
    store.link("a.v2", StepName.AREA, "k1")

    assert store.remove("k1") is False

    assert store.get("k1") is not None
    assert store.unreferenced() == []


def test_a_slot_link_names_the_artefact_of_a_step_of_a_slot_and_a_new_one_replaces_it(
    store: Artifacts,
) -> None:
    for key, step in (
        ("k3", StepName.ROUTES),
        ("k4", StepName.ROUTES),
        ("k5", StepName.TRAVELLERS_AND_BIKES),
    ):
        store.add(artifact(key, step))

    store.link_slot(SLOT, StepName.ROUTES, "k3")
    store.link_slot(SLOT, StepName.TRAVELLERS_AND_BIKES, "k5")
    store.link_slot(SLOT, StepName.ROUTES, "k4")

    assert store.links_of_slot(SLOT) == {
        StepName.ROUTES: "k4",
        StepName.TRAVELLERS_AND_BIKES: "k5",
    }
    assert store.links_of_slot(OTHER_SLOT) == {}
    assert store.links_of("a.v1") == {}


def test_an_artefact_a_slot_links_is_referenced_and_not_removed(store: Artifacts) -> None:
    store.add(artifact("k3", StepName.ROUTES))
    store.link_slot(SLOT, StepName.ROUTES, "k3")

    assert store.unreferenced() == []
    assert store.remove("k3") is False
    assert store.get("k3") is not None
