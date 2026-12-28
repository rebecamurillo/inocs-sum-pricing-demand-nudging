import threading
from dataclasses import dataclass
from datetime import date

from pricing_demo.application.errors import (
    NoCityDataYet,
    PackageDefaultsMissing,
    UnknownCityDataset,
)
from pricing_demo.application.ports.builds import Builds
from pricing_demo.application.ports.city_datasets import CityDatasets
from pricing_demo.application.ports.city_instances import CityInstances
from pricing_demo.application.ports.package_fingerprints import PackageFingerprints
from pricing_demo.application.ports.play_sets import PlaySets
from pricing_demo.application.ports.pricing_versions import PricingVersions
from pricing_demo.application.ports.run_repository import RunRepository
from pricing_demo.application.ports.waiter import Waiter
from pricing_demo.application.use_cases.build_instance_version import BuildInstanceVersion
from pricing_demo.application.use_cases.create_city_instance import (
    CreateCityInstance,
    FromPackageDefaults,
)
from pricing_demo.application.use_cases.create_instance_version import CreateInstanceVersion
from pricing_demo.application.use_cases.create_pricing_version import CreatePricingVersion
from pricing_demo.application.use_cases.list_service_dates import ListServiceDates
from pricing_demo.application.use_cases.run_pricing_slot import RunPricingSlot
from pricing_demo.application.use_cases.run_pricing_version import RunPricingVersion
from pricing_demo.application.use_cases.update_instance_version import UpdateInstanceVersion
from pricing_demo.application.use_cases.update_pricing_version import UpdatePricingVersion
from pricing_demo.domain.city_datasets import CityDataset
from pricing_demo.domain.city_instances import (
    CityInstance,
    InstanceParameters,
    InstanceVersion,
    instance_slug,
    parameters_from_defaults,
)
from pricing_demo.domain.errors import DomainError
from pricing_demo.domain.play_data import (
    PLAY_DATA_POLL_S,
    PlayBuildFailed,
    PlayDataReport,
    PlayDayReport,
    day_inputs_hash,
    expected_parameters,
    failed_slots,
    first_tuesday,
    play_version_name,
)
from pricing_demo.domain.play_sets import FIRST_TUESDAY, PlayDay, PlaySet, days_of
from pricing_demo.domain.pricing_versions import PricingVersion, VersionDay
from pricing_demo.domain.runs import FINISHED_STATES, Run, RunNotFound, RunState
from pricing_demo.domain.slot_states import day_run_of

LATEST = "latest"


@dataclass(frozen=True)
class _StoredDay:
    day: PlayDay
    inputs_hash: str
    version_id: str
    # Its day run had already ended when this call found it: its unpriced slots are run again.
    ended_before: bool


class RunPlaySet:
    """Turn a Play set into stored days: one pricing version per day of the set, each run.

    It never runs a step itself: it queues runs through the Lab's own use cases and reads them
    until they end; the running worker executes them (AD-3). The phases:

    1. The data set (`latest` is resolved once, at the start) and the set's city instance
       version, found by the resolved data set id and its full parameters (the package
       defaults, each parameter the set names replacing its default); a match that is not
       built is built, none is created and built; then the date (`first-tuesday` among the
       dates offered, or the ISO date as written).
    2. Each day in `days_of` order is found by its exact name `play/{set}/{day}/{inputs hash}`
       or created with its day, levels, stock rule, stock scale and goals, and its day run is
       queued. A version under another name is never read, changed or deleted.
    3. Every queued run is read every `PLAY_DATA_POLL_S` seconds until it has ended.
    4. For each day whose day run had already ended before this call, its unpriced slots are
       run again one at a time in time order; the first that does not end priced stops that
       day's re-run (a later slot of a chained day would fail `previous_slot_missing`). A day
       queued in this call is not run again in the same call. A refused slot run stops that
       day's re-run too, and its reason is carried on the day's report.

    Any other refusal of a use case it calls is raised as it is.
    """

    def __init__(
        self,
        play_sets: PlaySets,
        datasets: CityDatasets,
        instances: CityInstances,
        builds: Builds,
        pricing: PricingVersions,
        runs: RunRepository,
        fingerprints: PackageFingerprints,
        create_instance: CreateCityInstance,
        create_instance_version: CreateInstanceVersion,
        update_instance_version: UpdateInstanceVersion,
        build_instance_version: BuildInstanceVersion,
        service_dates: ListServiceDates,
        create_pricing_version: CreatePricingVersion,
        update_pricing_version: UpdatePricingVersion,
        run_pricing_version: RunPricingVersion,
        run_pricing_slot: RunPricingSlot,
        waiter: Waiter,
    ) -> None:
        self._play_sets = play_sets
        self._datasets = datasets
        self._instances = instances
        self._builds = builds
        self._pricing = pricing
        self._runs = runs
        self._fingerprints = fingerprints
        self._create_instance = create_instance
        self._create_instance_version = create_instance_version
        self._update_instance_version = update_instance_version
        self._build_instance_version = build_instance_version
        self._service_dates = service_dates
        self._create_pricing_version = create_pricing_version
        self._update_pricing_version = update_pricing_version
        self._run_pricing_version = run_pricing_version
        self._run_pricing_slot = run_pricing_slot
        self._waiter = waiter
        # Never set: the command waits its full interval between two reads.
        self._wake = threading.Event()

    def execute(self, set_id: str) -> PlayDataReport:
        play_set = self._play_sets.load(set_id)
        dataset = self._dataset(play_set.instance.dataset)
        instance_version_id = self._instance_version(play_set, dataset)
        resolved_date = self._date(play_set, instance_version_id)
        stored: list[_StoredDay] = []
        queued: list[str] = []
        for day in days_of(play_set):
            found, run_id = self._store_day(play_set, day, instance_version_id, resolved_date)
            stored.append(found)
            if run_id is not None:
                queued.append(run_id)
        for run_id in queued:
            self._wait_for(run_id)
        refusals = {
            item.version_id: self._rerun_unpriced(item.version_id)
            for item in stored
            if item.ended_before
        }
        return PlayDataReport(
            set_id,
            dataset.id,
            instance_version_id,
            resolved_date,
            tuple(self._report(item, refusals.get(item.version_id)) for item in stored),
        )

    def _dataset(self, wanted: str) -> CityDataset:
        if wanted == LATEST:
            latest = self._datasets.latest()
            if latest is None:
                raise NoCityDataYet()
            return latest
        dataset = self._datasets.get(wanted)
        if dataset is None:
            raise UnknownCityDataset(wanted)
        return dataset

    def _instance_version(self, play_set: PlaySet, dataset: CityDataset) -> str:
        fingerprint = self._fingerprints.latest()
        if fingerprint is None:
            raise PackageDefaultsMissing()
        expected = expected_parameters(
            parameters_from_defaults(fingerprint.defaults, dataset.preset),
            play_set.instance.parameters,
        )
        matches = [
            version
            for entry in self._instances.menu()
            if entry.instance.dataset_id == dataset.id
            for version in entry.versions
            if version.parameters == expected
        ]
        states = self._builds.latest_build_states([item.id for item in matches])
        built = [item for item in matches if states.get(item.id) is RunState.SUCCEEDED]
        if built:
            return min(built, key=lambda item: item.number).id
        building = [
            item for item in matches if states.get(item.id) in (RunState.QUEUED, RunState.RUNNING)
        ]
        if building:
            version_id = building[0].id
            latest = self._builds.latest_build_run(version_id)
            assert latest is not None  # its latest build state was read above
            self._built(version_id, latest.id)
            return version_id
        version_id = matches[0].id if matches else self._new_version(play_set, dataset, expected)
        self._built(version_id, self._build_instance_version.execute(version_id).id)
        return version_id

    def _built(self, version_id: str, run_id: str) -> None:
        ended = self._wait_for(run_id)
        if ended.state is not RunState.SUCCEEDED:
            code = None if ended.failure is None else ended.failure.code
            raise PlayBuildFailed(version_id, run_id, code)

    def _new_version(
        self, play_set: PlaySet, dataset: CityDataset, expected: InstanceParameters
    ) -> str:
        """A draft with the expected parameters: on the instance of the set's name when it is
        on the data set, else on `{name} {data set}`, created when absent."""
        name = play_set.instance.name
        instance = self._instances.get_instance(instance_slug(name))
        if instance is not None and instance.dataset_id != dataset.id:
            name = f"{name} {dataset.id}"
            instance = self._instances.get_instance(instance_slug(name))
        if instance is None:
            view = self._create_instance.execute(name, dataset.id, FromPackageDefaults())
            draft_id = view.version.id
        else:
            draft_id = self._draft_of(instance)
        self._update_instance_version.execute(draft_id, expected.as_dict())
        return draft_id

    def _draft_of(self, instance: CityInstance) -> str:
        """The instance's draft, or a new one based on its latest version."""
        versions: list[InstanceVersion] = next(
            list(entry.versions)
            for entry in self._instances.menu()
            if entry.instance.id == instance.id
        )
        draft = next((item for item in versions if item.status == "draft"), None)
        if draft is not None:
            return draft.id
        latest = max(versions, key=lambda item: item.number)
        return self._create_instance_version.execute(instance.id, latest.id).version.id

    def _date(self, play_set: PlaySet, instance_version_id: str) -> date:
        if play_set.day.date == FIRST_TUESDAY:
            return first_tuesday(self._service_dates.execute(instance_version_id).dates)
        return date.fromisoformat(play_set.day.date)

    def _store_day(
        self, play_set: PlaySet, day: PlayDay, instance_version_id: str, resolved_date: date
    ) -> tuple[_StoredDay, str | None]:
        """The day's version, found by its exact name or created, and the run to wait for."""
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
        if not named:
            grid = play_set.day
            view = self._create_pricing_version.execute(
                instance_version_id,
                name,
                None,
                VersionDay(resolved_date, grid.from_, grid.to, grid.every),
                dict(grid.levels),
                day.stock_rule,
                day.stock_scale,
            )
            version_id = view.version.id
            return _StoredDay(day, inputs_hash, version_id, False), self._queue_day(version_id, day)
        version = named[0]
        runs = self._pricing.pricing_runs(version.id)
        day_run = day_run_of(runs)
        ended_before = day_run is not None and day_run.state in FINISHED_STATES
        stored = _StoredDay(day, inputs_hash, version.id, ended_before)
        active = self._pricing.active_run_id(version.id)
        if active is not None:
            return stored, active
        if day_run is None:
            return stored, self._queue_day(version.id, day, version)
        return stored, None

    def _queue_day(
        self, version_id: str, day: PlayDay, version: PricingVersion | None = None
    ) -> str:
        """Give a draft the day's goals (the Lab's save; the same values again are harmless)
        and queue its day run."""
        if version is None or version.status == "draft":
            self._update_pricing_version.execute(version_id, dict(day.goals))
        return self._run_pricing_version.execute(version_id).id

    def _rerun_unpriced(self, version_id: str) -> str | None:
        """Run the unpriced slots again in time order, stopping at the first that does not end
        priced. A refused slot run is such a slot: its refusal is returned, so that one day
        that can no longer be run again (its graph changed, its date is not served) does not
        stop the report of every day of the set on each later call."""
        for slot in self._pricing.slots_of(version_id):
            if slot.id in self._pricing.priced_slots(version_id):
                continue
            try:
                run = self._run_pricing_slot.execute(version_id, slot.time)
            except DomainError as refusal:
                return str(refusal)
            self._wait_for(run.id)
            if slot.id not in self._pricing.priced_slots(version_id):
                return None
        return None

    def _wait_for(self, run_id: str) -> Run:
        while True:
            run = self._runs.get(run_id)
            if run is None:
                raise RunNotFound(f"There is no run {run_id}.")
            if run.state in FINISHED_STATES:
                return run
            self._waiter.wait(PLAY_DATA_POLL_S, self._wake)

    def _report(self, item: _StoredDay, refusal: str | None) -> PlayDayReport:
        version_id = item.version_id
        version = self._pricing.get(version_id)
        assert version is not None  # stored or found in this call; never deleted here
        latest = self._pricing.latest_run(version_id)
        return PlayDayReport(
            day_id=item.day.id,
            kind=item.day.kind,
            version_id=version_id,
            version_name=version.name,
            inputs_hash=item.inputs_hash,
            run_id=None if latest is None else latest.id,
            failed_slots=failed_slots(
                self._pricing.slot_ids(version_id),
                self._pricing.priced_slots(version_id),
                self._pricing.pricing_runs(version_id),
            ),
            refusal=refusal,
        )
