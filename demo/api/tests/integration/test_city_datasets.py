"""The PostgreSQL adapter's own behaviour; the shared suite is contract/test_city_datasets.py."""

from datetime import date

import pytest
from sqlalchemy import Engine, text
from sqlalchemy.exc import IntegrityError

from pricing_demo.domain.city_datasets import GENEVA_PRESET
from pricing_demo.infrastructure.fakes.city_datasets import fake_city_dataset
from pricing_demo.infrastructure.persistence.city_datasets import PostgresCityDatasets
from tests.support.runs import T0

pytestmark = pytest.mark.integration


def test_the_table_has_the_columns_of_the_data_set(migrated_database: Engine) -> None:
    with migrated_database.connect() as connection:
        columns = connection.execute(
            text(
                "SELECT column_name, is_nullable FROM information_schema.columns "
                "WHERE table_name = 'city_datasets' ORDER BY ordinal_position"
            )
        ).all()

    assert [name for name, _ in columns] == [
        "id",
        "name",
        "gtfs_file",
        "gtfs_sha256",
        "gtfs_source_sha256",
        "gtfs_valid_from",
        "gtfs_valid_to",
        "gtfs_timezone",
        "gbfs_file",
        "gbfs_sha256",
        "gbfs_source_url",
        "gbfs_fetched_at",
        "available_area",
        "preset",
        "routing_date",
        "routing_time",
        "arrive_by",
        "routing_date_provisional",
        "created_at",
        "bus_shapes",
        "bus_shapes_reason",
        "shape_tool_image",
        "gtfs_operator",
        "service_dates",
    ]
    assert dict(columns) == {
        **{name: "NO" for name, _ in columns},
        "bus_shapes_reason": "YES",
        "shape_tool_image": "YES",
        "gtfs_operator": "YES",
        "service_dates": "YES",
    }


def test_the_stored_json_holds_the_polygon_and_the_preset(migrated_database: Engine) -> None:
    PostgresCityDatasets(migrated_database).add(fake_city_dataset("a", T0))

    with migrated_database.connect() as connection:
        row = connection.execute(text("SELECT available_area, preset FROM city_datasets")).one()

    assert row.available_area["type"] == "Polygon"
    assert row.preset == {
        "centre_lat": GENEVA_PRESET.centre_lat,
        "centre_lon": GENEVA_PRESET.centre_lon,
        "radius_m": 3000,
    }


def test_a_validity_that_ends_before_it_starts_is_refused(migrated_database: Engine) -> None:
    from dataclasses import replace

    original = fake_city_dataset("a", T0)
    backwards = replace(original, gtfs=replace(original.gtfs, valid_from=date(2025, 12, 14)))

    with pytest.raises(IntegrityError):
        PostgresCityDatasets(migrated_database).add(backwards)


def test_a_data_set_that_generated_shapes_cannot_carry_a_reason(
    migrated_database: Engine,
) -> None:
    from dataclasses import replace

    original = fake_city_dataset("a", T0)
    contradictory = replace(
        original, bus_shapes=replace(original.bus_shapes, reason="no bus shape was produced")
    )

    with pytest.raises(IntegrityError, match="bus_shapes_reason"):
        PostgresCityDatasets(migrated_database).add(contradictory)


def test_a_data_set_without_shapes_must_carry_a_reason(migrated_database: Engine) -> None:
    from dataclasses import replace

    original = fake_city_dataset("a", T0)
    unexplained = replace(
        original, bus_shapes=replace(original.bus_shapes, status="none", reason=None)
    )

    with pytest.raises(IntegrityError, match="bus_shapes_reason"):
        PostgresCityDatasets(migrated_database).add(unexplained)


def test_an_unknown_bus_shapes_status_is_refused(migrated_database: Engine) -> None:
    from dataclasses import replace

    original = fake_city_dataset("a", T0)
    unknown = replace(
        original,
        bus_shapes=replace(original.bus_shapes, status="partial"),  # type: ignore[arg-type]
    )

    with pytest.raises(IntegrityError, match="ck_city_datasets_bus_shapes"):
        PostgresCityDatasets(migrated_database).add(unknown)


def test_the_service_dates_are_stored_and_read_back_as_dates(migrated_database: Engine) -> None:
    from dataclasses import replace

    store = PostgresCityDatasets(migrated_database)
    filled = replace(
        fake_city_dataset("a", T0), service_dates=(date(2025, 3, 10), date(2025, 3, 11))
    )
    empty = replace(fake_city_dataset("b", T0), service_dates=None)

    store.add(filled)
    store.add(empty)

    assert store.get("a") == filled
    assert store.get("b") == empty
    assert [item.id for item in store.without_service_dates()] == ["b"]

    store.set_service_dates("b", {date(2025, 12, 13), date(2024, 12, 15)})

    found = store.get("b")
    assert found is not None
    assert found.service_dates == (date(2024, 12, 15), date(2025, 12, 13))
    assert all(type(day) is date for day in found.service_dates)
    assert store.without_service_dates() == []
