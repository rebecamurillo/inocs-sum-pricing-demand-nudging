"""The PostgreSQL `PairConstantsStore` on the `pair_constants` table."""

import pytest
from sqlalchemy import Engine, text

from pricing_demo.domain.pair_constants import BASELINE_RULE_ID, PairConstant
from pricing_demo.infrastructure.persistence.pair_constants import PostgresPairConstants
from tests.support.instances import ensure_instance_versions

pytestmark = pytest.mark.integration

V1, V2 = "geneva-3km.v1", "geneva-3km.v2"
ROWS = [PairConstant("H2", "H1", 30, 3.25), PairConstant("H1", "H2", 12, 1.0 / 3)]


def test_the_rows_of_a_version_are_read_back_by_origin_then_destination(
    migrated_database: Engine,
) -> None:
    ensure_instance_versions(migrated_database, [V1, V2])
    store = PostgresPairConstants(migrated_database)

    store.add(V1, ROWS, BASELINE_RULE_ID)

    assert list(store.of_version(V1)) == sorted(ROWS, key=lambda item: item.origin)
    assert list(store.of_version(V2)) == []
    with migrated_database.connect() as connection:
        rules = connection.execute(text("SELECT DISTINCT rule_id FROM pair_constants")).scalars()
        assert list(rules) == [BASELINE_RULE_ID]


def test_has_and_the_total_are_none_until_rows_exist(migrated_database: Engine) -> None:
    ensure_instance_versions(migrated_database, [V1])
    store = PostgresPairConstants(migrated_database)
    assert not store.has(V1)
    assert store.total_baseline(V1) is None

    store.add(V1, ROWS, BASELINE_RULE_ID)

    assert store.has(V1)
    assert store.total_baseline(V1) == 42


def test_a_second_add_leaves_the_rows_already_there(migrated_database: Engine) -> None:
    ensure_instance_versions(migrated_database, [V1])
    store = PostgresPairConstants(migrated_database)
    store.add(V1, ROWS, BASELINE_RULE_ID)

    store.add(
        V1,
        [PairConstant("H1", "H2", 99, 9.0), PairConstant("H1", "H3", 5, 2.0)],
        BASELINE_RULE_ID,
    )

    found = {(item.origin, item.destination): item for item in store.of_version(V1)}
    assert found[("H1", "H2")] == ROWS[1]
    assert found[("H1", "H3")].baseline == 5
    assert store.total_baseline(V1) == 47


def test_the_rows_go_with_their_instance_version(migrated_database: Engine) -> None:
    ensure_instance_versions(migrated_database, [V1])
    store = PostgresPairConstants(migrated_database)
    store.add(V1, ROWS, BASELINE_RULE_ID)

    with migrated_database.begin() as connection:
        connection.execute(text("DELETE FROM instance_versions WHERE id = :id"), {"id": V1})

    assert not store.has(V1)
