from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import UTC, date
from typing import cast

from pricing_demo.application.errors import UnknownCityDataset
from pricing_demo.application.play_instance_lookup import built_instance_version
from pricing_demo.application.ports.artifacts import Artifacts
from pricing_demo.application.ports.builds import Builds
from pricing_demo.application.ports.city_datasets import CityDatasets
from pricing_demo.application.ports.city_instances import CityInstances
from pricing_demo.application.ports.clock import Clock
from pricing_demo.application.ports.package_fingerprints import PackageFingerprints
from pricing_demo.application.ports.play_bundles import PlayBundles
from pricing_demo.application.ports.play_sets import PlaySets
from pricing_demo.application.ports.pricing_versions import PricingVersions
from pricing_demo.application.ports.read_model import ReadModel
from pricing_demo.application.ports.simulations import LinkedSimulation, Simulations
from pricing_demo.application.ports.slot_summaries import SlotSummaries
from pricing_demo.application.ports.solves import Solves
from pricing_demo.application.start_stocks import Scheme, SlotInstanceMissing, StartStocks
from pricing_demo.domain.city_instances import Number
from pricing_demo.domain.derived_result import station_is_empty, station_is_full
from pricing_demo.domain.play_bundle import Mode
from pricing_demo.domain.play_bundle_size import FileSize
from pricing_demo.domain.play_data import day_inputs_hash, play_version_name
from pricing_demo.domain.play_export import (
    ChoiceRead,
    CityRead,
    DayRead,
    ExportInputs,
    MoreBikesRead,
    OfferRead,
    PlayDayNotStored,
    PlayInstanceNotBuilt,
    PlayRunsReportMissing,
    PlaySlotNotReadable,
    ProvenanceRead,
    StationEndRead,
    StepRead,
    TippingRead,
    build_bundle,
    index_entry,
    updated_index,
)
from pricing_demo.domain.play_sets import FIRST_TUESDAY, PlayDay, PlaySet, days_of
from pricing_demo.domain.pricing_versions import INTERMODAL_FARE, PricingGoals, PricingVersion, Slot
from pricing_demo.domain.read_model import RouteOptionRow, StationBikesRow
from pricing_demo.domain.runs import FINISHED_STATES, StepName
from pricing_demo.domain.slot_states import FLAT, MODEL_PRICES, day_run_of
from pricing_demo.domain.slot_summary import SLOT_SUMMARY_DERIVATION_VERSION
from pricing_demo.domain.solves import PT_BIKE
from pricing_demo.domain.start_stock import StartStock, with_start


@dataclass(frozen=True)
class ExportResult:
    bundle_id: str
    path: str
    # Each written file by name with its size, for the size report; None: not measured.
    sizes: Mapping[str, FileSize] | None = None


@dataclass(frozen=True)
class _SlotRead:
    """What one priced slot of one stored day gives the bundle, and what the city and the
    provenance read of it."""

    slot_id: str
    model: StepRead
    flat: StepRead
    instance_key: str
    rule: str


@dataclass(frozen=True)
class _First:
    version_id: str
    slot: _SlotRead


@dataclass(frozen=True)
class _StoredDay:
    read: DayRead
    version: PricingVersion
    slots: Mapping[str, _SlotRead]


class ExportPlaySet:
    """Write the Play bundle of a Play set from its stored days (stories p2-2 and p2-3, PA-6).

    It reads only what `play-data` stored for the set as it is now: the data set id of its
    `runs.json` (never `latest`), the built instance version of that data set with the set's
    parameters (never created), and for each day the finished version named after the hash of
    its current inputs. Every figure is computed in `domain/play_export.py`. Nothing is written
    when any read or check is refused.
    """

    def __init__(
        self,
        play_sets: PlaySets,
        bundles: PlayBundles,
        datasets: CityDatasets,
        instances: CityInstances,
        builds: Builds,
        fingerprints: PackageFingerprints,
        pricing: PricingVersions,
        solves: Solves,
        simulations: Simulations,
        slot_summaries: SlotSummaries,
        start_stocks: StartStocks,
        artifacts: Artifacts,
        read_model: ReadModel,
        clock: Clock,
    ) -> None:
        self._play_sets = play_sets
        self._bundles = bundles
        self._datasets = datasets
        self._instances = instances
        self._builds = builds
        self._fingerprints = fingerprints
        self._pricing = pricing
        self._solves = solves
        self._simulations = simulations
        self._slot_summaries = slot_summaries
        self._start_stocks = start_stocks
        self._artifacts = artifacts
        self._read_model = read_model
        self._clock = clock
        self._options: dict[str, tuple[RouteOptionRow, ...]] = {}
        self._station_bikes: dict[str, tuple[StationBikesRow, ...]] = {}
        self._tipping: dict[str, tuple[TippingRead, ...]] = {}

    def execute(self, set_id: str) -> ExportResult:
        play_set = self._play_sets.load(set_id)
        report = self._bundles.read_runs_report(set_id)
        if report is None:
            raise PlayRunsReportMissing(set_id, "there is no runs.json: run play-data first")
        dataset_id = report.get("dataset_id")
        if not isinstance(dataset_id, str) or not dataset_id:
            raise PlayRunsReportMissing(set_id, "its runs.json has no dataset_id")
        dataset = self._datasets.get(dataset_id)
        if dataset is None:
            raise UnknownCityDataset(dataset_id)
        instance_version_id = built_instance_version(
            self._instances,
            self._builds,
            self._fingerprints,
            dataset,
            play_set.instance.parameters,
        )
        if instance_version_id is None:
            raise PlayInstanceNotBuilt(set_id, dataset_id)
        resolved_date = self._date(play_set, report)
        days = [
            self._stored_day(play_set, day, instance_version_id, resolved_date)
            for day in days_of(play_set)
        ]
        reference = next(item for item in days if item.read.day.id == play_set.reference_day_id)
        first_priced = self._first_priced(reference, days)
        first = first_priced.slot
        version = self._instances.get_version(instance_version_id)
        assert version is not None  # found by the lookup above
        hubs_links = self._artifacts.links_of(instance_version_id)
        times = list(play_set.day.levels)
        city = CityRead(
            dataset_name=dataset.name,
            centre_lat=float(version.parameters.center_lat),
            centre_lon=float(version.parameters.center_lon),
            radius_m=float(version.parameters.radius_m),
            hubs=tuple(self._read_model.hubs(hubs_links[StepName.HUBS])),
            stations=tuple(self._read_model.stations(hubs_links[StepName.AREA])),
            station_bikes=self._bikes_of(first.instance_key),
            hub_pairs=tuple(self._read_model.hub_pairs(first.instance_key)),
            route_options={
                time: self._options_of(found.instance_key)
                for time in times
                if (found := self._slot_at(time, [reference, *days])) is not None
            },
        )
        solve = self._solves.solve_of(first_priced.version_id, first.slot_id)
        provenance = ProvenanceRead(
            package_fingerprint=solve.provenance.package_fingerprint if solve else "",
            solver_version=solve.provenance.gurobi_version if solve else "",
            instance_hash=first.instance_key,
            dataset_hashes={"gtfs": dataset.gtfs.sha256, "gbfs": dataset.gbfs.sha256},
            simulation_rule=first.rule,
        )
        bundle = build_bundle(
            ExportInputs(
                play_set=play_set,
                days=tuple(item.read for item in days),
                city=city,
                provenance=provenance,
                set_file_hash=self._play_sets.file_sha256(set_id),
                exported_at=self._clock.now().astimezone(UTC).isoformat(),
            )
        )
        path = self._bundles.write_bundle(bundle)
        self._bundles.write_index(
            updated_index(self._bundles.read_index(), index_entry(bundle.manifest))
        )
        bundle_id = bundle.manifest.bundle_id
        return ExportResult(bundle_id, path, self._bundles.file_sizes(bundle_id))

    def _date(self, play_set: PlaySet, report: Mapping[str, object]) -> date:
        """The set's ISO date, or the first Tuesday `play-data` resolved (re-resolving it would
        need the trip planner)."""
        if play_set.day.date != FIRST_TUESDAY:
            return date.fromisoformat(play_set.day.date)
        written = report.get("date")
        try:
            return date.fromisoformat(cast(str, written))
        except (TypeError, ValueError):
            raise PlayRunsReportMissing(play_set.id, "its runs.json has no date") from None

    def _stored_day(
        self, play_set: PlaySet, day: PlayDay, instance_version_id: str, resolved_date: date
    ) -> _StoredDay:
        inputs_hash = day_inputs_hash(day, play_set.day, resolved_date, instance_version_id)
        name = play_version_name(play_set.id, day.id, inputs_hash)
        named = sorted(
            (
                summary.version
                for summary in self._pricing.list_for(instance_version_id)
                if summary.version.name == name
            ),
            key=lambda version: (version.created_at, version.id),
        )
        version = next((item for item in named if self._finished(item.id)), None)
        if version is None:
            raise PlayDayNotStored(day.id, name)
        priced = self._pricing.priced_slots(version.id)
        linked = self._simulations.linked_of(version.id)
        slots = {
            slot.time: self._slot(version, slot, linked)
            for slot in self._pricing.slots_of(version.id)
            if slot.id in priced
        }
        times = list(play_set.day.levels)
        read = DayRead(
            day=day,
            goals=_goals_read(version.goals),
            model={time: slots[time].model if time in slots else None for time in times},
            flat={time: slots[time].flat if time in slots else None for time in times},
        )
        return _StoredDay(read, version, slots)

    def _finished(self, version_id: str) -> bool:
        day_run = day_run_of(self._pricing.pricing_runs(version_id))
        return day_run is not None and day_run.state in FINISHED_STATES

    def _slot(
        self, version: PricingVersion, slot: Slot, linked: Sequence[LinkedSimulation]
    ) -> _SlotRead:
        """The slot's two simulations under the one rule both schemes share (the latest when
        several do), its solve's offers and its start stock."""
        by_rule: dict[tuple[str, int], dict[str, LinkedSimulation]] = {}
        for link in linked:
            if link.slot_id == slot.id:
                by_rule.setdefault((link.rule_id, link.rule_version), {})[link.price_scheme] = link
        shared = [found for found in by_rule.values() if {MODEL_PRICES, FLAT} <= set(found)]
        if not shared:
            raise PlaySlotNotReadable(
                slot.id,
                "it has no simulation under the model's prices and the flat price by one rule",
            )
        links = max(
            shared, key=lambda found: max(found[MODEL_PRICES].created_at, found[FLAT].created_at)
        )
        rule_id, rule_version = links[MODEL_PRICES].rule_id, links[MODEL_PRICES].rule_version
        instance_key = self._artifacts.links_of_slot(slot.id).get(StepName.TRAVELLERS_AND_BIKES)
        if instance_key is None:
            raise PlaySlotNotReadable(slot.id, "it has no stored instance")
        solve_key = self._solves.solve_key_of(version.id, slot.id)
        assert solve_key is not None  # a priced slot has its solve
        summary = self._slot_summaries.current(
            [slot.id], SLOT_SUMMARY_DERIVATION_VERSION, rule_id, rule_version
        ).get(slot.id)
        more: MoreBikesRead | None = None
        if summary is not None:
            added = summary.numbers.get("bikes_added")
            not_fitted = summary.numbers.get("bikes_not_fitted")
            more = MoreBikesRead(
                None if added is None or added.value is None else int(added.value),
                None if not_fitted is None or not_fitted.value is None else int(not_fitted.value),
            )
        flat_key = links[FLAT].simulation_key
        steps = {
            scheme: self._step(
                version, slot, links[scheme], instance_key, solve_key, flat_key, more
            )
            for scheme in (MODEL_PRICES, FLAT)
        }
        return _SlotRead(
            slot.id, steps[MODEL_PRICES], steps[FLAT], instance_key, f"{rule_id} v{rule_version}"
        )

    def _step(
        self,
        version: PricingVersion,
        slot: Slot,
        link: LinkedSimulation,
        instance_key: str,
        solve_key: str,
        flat_key: str,
        more: MoreBikesRead | None,
    ) -> StepRead:
        stored = self._simulations.stored_of(link.simulation_key)
        summary = self._simulations.summary_of(link.simulation_key)
        if stored is None or summary is None:
            raise PlaySlotNotReadable(
                slot.id, f"its simulation {link.simulation_key} is not stored"
            )
        options = self._options_of(instance_key)
        legs = {item.arc_id: item.bike_legs or 0 for item in options}
        choices = tuple(
            ChoiceRead(
                row.arc_id,
                row.origin_hub,
                row.destination_hub,
                cast(Mode, row.mode),
                row.travellers,
                row.price_chf,
                legs.get(row.arc_id, 0),
            )
            for row in stored.rows.choices
        )
        travellers = {"pt_bike": 0, "pt_only": 0, "car": 0}
        for item in choices:
            travellers[item.mode] += item.travellers
        if link.price_scheme == MODEL_PRICES:
            offers = tuple(
                OfferRead(row.arc_id, row.origin_hub, row.destination_hub, row.bike_price)
                for row in self._solves.rows(solve_key)
                if row.type == PT_BIKE and row.bike_price is not None
            )
        else:
            price = float(stored.flat_price_amount_chf or 0.0)
            offers = tuple(
                OfferRead(item.arc_id, item.origin_hub, item.destination_hub, price)
                for item in options
                if item.mode == "pt_bike"
            )
        try:
            stock = self._start_stocks.of(
                version, slot.id, cast(Scheme, link.price_scheme), link.rule_id, link.rule_version
            )
        except SlotInstanceMissing as missing:
            raise PlaySlotNotReadable(
                slot.id, f"its start stock cannot be read: {missing}"
            ) from missing
        if stock is not None and not isinstance(stock, StartStock):
            raise PlaySlotNotReadable(
                slot.id,
                f"it has no start stock: the slot before it, {stock.previous_slot_id}, has no "
                f"end stock under the {link.price_scheme} scheme",
            )
        start = with_start(self._bikes_of(instance_key), stock)
        return StepRead(
            time=slot.time,
            travellers=travellers,
            choices=choices,
            offers=offers,
            bike_rides=summary.bike_rides,
            bike_revenue_chf=summary.bike_revenue_chf,
            stations_end=tuple(
                StationEndRead(row.station_id, row.bikes_end, row.empty, row.full)
                for row in stored.rows.stations
            ),
            stations_start_empty=tuple(
                row.station_id for row in start if station_is_empty(row.inventory_start)
            ),
            stations_start_full=tuple(
                row.station_id
                for row in start
                if station_is_full(row.inventory_start, row.capacity)
            ),
            pt_fare_chf=stored.pt_fare_chf,
            car_parking_fee_chf=stored.car_parking_fee_chf,
            flat_key=flat_key,
            more_bikes=more if link.price_scheme == MODEL_PRICES else None,
            start_stock=None if stock is None else dict(stock.bikes),
            tipping=self._tipping_of(solve_key),
            instance_key=instance_key,
            pt_fare_intermodal_chf=stored.pt_fare_intermodal_chf,
        )

    def _options_of(self, instance_key: str) -> tuple[RouteOptionRow, ...]:
        if instance_key not in self._options:
            self._options[instance_key] = tuple(self._read_model.route_options(instance_key))
        return self._options[instance_key]

    def _tipping_of(self, solve_key: str) -> tuple[TippingRead, ...]:
        """The solve's stored tipping prices (rule `tipping-price v1`), read once per solve."""
        if solve_key not in self._tipping:
            self._tipping[solve_key] = tuple(
                TippingRead(item.arc_id, item.tipping_price_chf, item.best_other)
                for item in self._solves.tipping_prices_of(solve_key)
            )
        return self._tipping[solve_key]

    def _bikes_of(self, instance_key: str) -> tuple[StationBikesRow, ...]:
        if instance_key not in self._station_bikes:
            self._station_bikes[instance_key] = tuple(self._read_model.station_bikes(instance_key))
        return self._station_bikes[instance_key]

    @staticmethod
    def _slot_at(time: str, days: Sequence[_StoredDay]) -> _SlotRead | None:
        return next((item.slots[time] for item in days if time in item.slots), None)

    @staticmethod
    def _first_priced(reference: _StoredDay, days: Sequence[_StoredDay]) -> _First:
        """The reference day's first priced step (else the first of any day): the instance,
        the solve and the rule the provenance names."""
        for item in (reference, *days):
            for found in item.slots.values():
                return _First(item.version.id, found)
        raise PlayDayNotStored(reference.read.day.id, reference.version.name)


def _goals_read(goals: PricingGoals) -> dict[str, Number]:
    """The version's goals, with the integrated fare only when it is set (a scenario-2 day)."""
    found = goals.as_dict()
    if goals.pt_fare_intermodal_chf is not None:
        found[INTERMODAL_FARE] = goals.pt_fare_intermodal_chf
    return found
