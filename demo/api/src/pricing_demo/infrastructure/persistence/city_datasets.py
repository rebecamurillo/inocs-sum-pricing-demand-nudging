from collections.abc import Collection, Sequence
from datetime import date

from sqlalchemy import Engine, func, select

from pricing_demo.domain.city_datasets import (
    BoundingBox,
    BusShapes,
    CityDataset,
    GbfsSnapshot,
    GtfsSnapshot,
    Preset,
    RoutingMoment,
)
from pricing_demo.infrastructure.persistence.tables import city_datasets


def _polygon_box(polygon: dict[str, object]) -> BoundingBox:
    ring = polygon["coordinates"][0]  # type: ignore[index]
    lons = [point[0] for point in ring]
    lats = [point[1] for point in ring]
    return BoundingBox(min(lons), min(lats), max(lons), max(lats))


class PostgresCityDatasets:
    def __init__(self, engine: Engine) -> None:
        self._engine = engine

    def add(self, dataset: CityDataset) -> None:
        with self._engine.begin() as connection:
            connection.execute(
                city_datasets.insert().values(
                    id=dataset.id,
                    name=dataset.name,
                    gtfs_file=dataset.gtfs.file,
                    gtfs_sha256=dataset.gtfs.sha256,
                    gtfs_source_sha256=dataset.gtfs.source_sha256,
                    gtfs_valid_from=dataset.gtfs.valid_from,
                    gtfs_valid_to=dataset.gtfs.valid_to,
                    gtfs_timezone=dataset.gtfs.timezone,
                    gtfs_operator=dataset.gtfs.operator,
                    gbfs_file=dataset.gbfs.file,
                    gbfs_sha256=dataset.gbfs.sha256,
                    gbfs_source_url=dataset.gbfs.source_url,
                    gbfs_fetched_at=dataset.gbfs.fetched_at,
                    available_area=dataset.available_area.to_geojson_polygon(),
                    preset={
                        "centre_lat": dataset.preset.centre_lat,
                        "centre_lon": dataset.preset.centre_lon,
                        "radius_m": dataset.preset.radius_m,
                    },
                    routing_date=dataset.routing_moment.date,
                    routing_time=dataset.routing_moment.time,
                    arrive_by=dataset.routing_moment.arrive_by,
                    routing_date_provisional=dataset.routing_moment.provisional,
                    bus_shapes=dataset.bus_shapes.status,
                    bus_shapes_reason=dataset.bus_shapes.reason,
                    shape_tool_image=dataset.bus_shapes.tool_image,
                    created_at=dataset.created_at,
                    service_dates=None
                    if dataset.service_dates is None
                    else sorted(dataset.service_dates),
                )
            )

    def list(self) -> Sequence[CityDataset]:
        query = select(city_datasets).order_by(city_datasets.c.created_at, city_datasets.c.id)
        with self._engine.connect() as connection:
            return [self._dataset(row) for row in connection.execute(query)]

    def get(self, dataset_id: str) -> CityDataset | None:
        with self._engine.connect() as connection:
            row = connection.execute(
                select(city_datasets).where(city_datasets.c.id == dataset_id)
            ).first()
        return self._dataset(row) if row else None

    def latest(self) -> CityDataset | None:
        query = (
            select(city_datasets)
            .order_by(city_datasets.c.created_at.desc(), city_datasets.c.id.desc())
            .limit(1)
        )
        with self._engine.connect() as connection:
            row = connection.execute(query).first()
        return self._dataset(row) if row else None

    def ids_starting_with(self, prefix: str) -> Collection[str]:
        escaped = prefix.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        query = select(city_datasets.c.id).where(
            city_datasets.c.id.like(escaped + "%", escape="\\")
        )
        with self._engine.connect() as connection:
            return {row.id for row in connection.execute(query)}

    def count(self) -> int:
        with self._engine.connect() as connection:
            return connection.execute(select(func.count()).select_from(city_datasets)).scalar_one()

    def without_service_dates(self) -> Sequence[CityDataset]:
        query = (
            select(city_datasets)
            .where(city_datasets.c.service_dates.is_(None))
            .order_by(city_datasets.c.created_at, city_datasets.c.id)
        )
        with self._engine.connect() as connection:
            return [self._dataset(row) for row in connection.execute(query)]

    def set_service_dates(self, dataset_id: str, dates: Collection[date]) -> None:
        with self._engine.begin() as connection:
            connection.execute(
                city_datasets.update()
                .where(city_datasets.c.id == dataset_id)
                .values(service_dates=sorted(dates))
            )

    @staticmethod
    def _dataset(row) -> CityDataset:  # type: ignore[no-untyped-def]
        return CityDataset(
            id=row.id,
            name=row.name,
            gtfs=GtfsSnapshot(
                file=row.gtfs_file,
                sha256=row.gtfs_sha256,
                source_sha256=row.gtfs_source_sha256,
                valid_from=row.gtfs_valid_from,
                valid_to=row.gtfs_valid_to,
                timezone=row.gtfs_timezone,
                operator=row.gtfs_operator,
            ),
            gbfs=GbfsSnapshot(
                file=row.gbfs_file,
                sha256=row.gbfs_sha256,
                source_url=row.gbfs_source_url,
                fetched_at=row.gbfs_fetched_at,
            ),
            available_area=_polygon_box(row.available_area),
            preset=Preset(
                centre_lat=row.preset["centre_lat"],
                centre_lon=row.preset["centre_lon"],
                radius_m=row.preset["radius_m"],
            ),
            routing_moment=RoutingMoment(
                date=row.routing_date,
                time=row.routing_time,
                arrive_by=row.arrive_by,
                provisional=row.routing_date_provisional,
            ),
            bus_shapes=BusShapes(row.bus_shapes, row.bus_shapes_reason, row.shape_tool_image),
            created_at=row.created_at,
            service_dates=None if row.service_dates is None else tuple(row.service_dates),
        )
