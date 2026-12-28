import threading
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from datetime import date

from pricing_demo.application.errors import NoCityDataYet, UnknownCityDataset
from pricing_demo.application.play_instance_lookup import (
    expected_instance_parameters,
    lowest_built,
    matching_versions,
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
    Number,
    instance_slug,
)
from pricing_demo.domain.errors import DomainError
from pricing_demo.domain.play_data import (
    NO_WORKER_AFTER_S,
    PLAY_DATA_POLL_S,
    BuildAwaited,
    DayEnded,
    DaysStored,
    FailedSlot,
    NoWorkerRunning,
    NoWorkerSeen,
    PlayBuildFailed,
    PlayDataEvent,
    PlayDataReport,
    PlayDayReport,
    SlotRerun,
    WorkerSeenAgain,
    day_inputs_hash,
    failed_slots,
    first_tuesday,
    play_version_name,
)
from pricing_demo.domain.play_sets import FIRST_TUESDAY, PlayDay, PlaySet, days_of
from pricing_demo.domain.pricing_versions import INTERMODAL_FARE, PricingVersion, VersionDay
from pricing_demo.domain.runs import FINISHED_STATES, Run, RunNotFound, RunState
from pricing_demo.domain.slot_states import day_run_of

LATEST = "latest"


@dataclass(frozen=True)
class PlayDataWatch:
    """How one call waits: after `no_worker_after_s` seconds in which no worker reported and no
    awaited run ended, it tells `notify` once that no worker seems to be running and goes on
    waiting, or stops with `NoWorkerRunning` when `stop_without_worker` is set. `notify` is
    also told each step of the call (`PlayDataEvent`)."""

    no_worker_after_s: float = NO_WORKER_AFTER_S
    stop_without_worker: bool = False
    notify: Callable[[PlayDataEvent], None] | None = None


@dataclass(frozen=True)
class _StoredDay:
    day: PlayDay
    inputs_hash: str
    version_id: str
    # Its day run had already ended when this call found it: its unpriced slots are run again.
    ended_before: bool


class _Waiting:
    """The waits of one call and what they see of the worker.

    A worker reports every few seconds, also during a step. Between two waits the latest
    report is read again: while it does not change and no awaited run ends, the silence
    grows by the wait; a new report or an ended run starts it again. No clock is read, so a
    difference between this machine's time and the database's cannot make a worker look gone.
    """

    def __init__(
        self, runs: RunRepository, waiter: Waiter, wake: threading.Event, watch: PlayDataWatch
    ) -> None:
        self._runs = runs
        self._waiter = waiter
        self._wake = wake
        self._watch = watch
        self._report = runs.latest_worker_heartbeat()
        self._silent_s = 0.0
        self._said = False

    def notify(self, event: PlayDataEvent) -> None:
        if self._watch.notify is not None:
            self._watch.notify(event)

    def run_ended(self) -> None:
        self._heard()

    def pause(self, pending_runs: int) -> None:
        """Say or refuse a silence that has lasted, then let one poll interval pass."""
        if not self._said and self._silent_s >= self._watch.no_worker_after_s:
            if self._watch.stop_without_worker:
                raise NoWorkerRunning(self._silent_s, pending_runs)
            self._said = True
            self.notify(NoWorkerSeen(self._silent_s, pending_runs))
        self._waiter.wait(PLAY_DATA_POLL_S, self._wake)
        report = self._runs.latest_worker_heartbeat()
        if report != self._report:
            self._report = report
            self._heard()
        else:
            self._silent_s += PLAY_DATA_POLL_S

    def _heard(self) -> None:
        self._silent_s = 0.0
        if self._said:
            self._said = False
            self.notify(WorkerSeenAgain())


class _Progress:
    """The days that have ended, told to the call's listener as each one ends."""

    def __init__(self, total: int, finished: Sequence[str], waiting: _Waiting) -> None:
        self._total = total
        self._done = list(finished)
        self._failed: list[str] = []
        self._waiting = waiting

    def ended(self, day_id: str, failed: tuple[FailedSlot, ...]) -> None:
        if day_id in self._done:
            return
        self._done.append(day_id)
        if failed:
            self._failed.append(day_id)
        self._waiting.notify(
            DayEnded(len(self._done), self._total, day_id, failed, tuple(self._failed))
        )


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

    A call can be stopped at any point (Ctrl-C, `NoWorkerRunning`) and made again: what it
    queued stays queued and the worker goes on with it; the next call finds each day by its
    name, waits for a run that is queued or running, queues none for a day that has its day
    run, and computes no priced slot again. A day's failure never stops another day: each day
    is its own run. The call's `PlayDataWatch` is told each step, and what to do when no
    worker reports (`_Waiting`).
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

    def execute(self, set_id: str, watch: PlayDataWatch | None = None) -> PlayDataReport:
        play_set = self._play_sets.load(set_id)
        waiting = _Waiting(self._runs, self._waiter, self._wake, watch or PlayDataWatch())
        dataset = self._dataset(play_set.instance.dataset)
        instance_version_id = self._instance_version(play_set, dataset, waiting)
        resolved_date = self._date(play_set, instance_version_id)
        stored: list[_StoredDay] = []
        awaited: dict[str, _StoredDay] = {}
        for day in days_of(play_set):
            found, run_id = self._store_day(play_set, day, instance_version_id, resolved_date)
            stored.append(found)
            if run_id is not None:
                awaited[run_id] = found
        waited_for = {item.version_id for item in awaited.values()}
        before = [item for item in stored if item.ended_before]
        # Ended before this call with nothing queued: every slot priced, or slots to run again.
        settled = [item for item in before if item.version_id not in waited_for]
        to_rerun = [item for item in settled if self._failed_slots(item.version_id)]
        finished = [item.day.id for item in settled if item not in to_rerun]
        waiting.notify(DaysStored(len(stored), len(finished), len(to_rerun), len(awaited)))
        progress = _Progress(len(stored), finished, waiting)

        def day_run_ended(run_id: str) -> None:
            item = awaited[run_id]
            # A day that ended before this call is told once its unpriced slots were run again.
            if not item.ended_before:
                progress.ended(item.day.id, self._failed_slots(item.version_id))

        self._wait_for(list(awaited), waiting, day_run_ended)
        refusals: dict[str, str | None] = {}
        for item in before:
            refusals[item.version_id] = self._rerun_unpriced(item, waiting)
            progress.ended(item.day.id, self._failed_slots(item.version_id))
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

    def _instance_version(self, play_set: PlaySet, dataset: CityDataset, waiting: _Waiting) -> str:
        expected = expected_instance_parameters(
            self._fingerprints, dataset, play_set.instance.parameters
        )
        matches = matching_versions(self._instances, dataset, expected)
        states = self._builds.latest_build_states([item.id for item in matches])
        built = lowest_built(matches, states)
        if built is not None:
            return built.id
        building = [
            item for item in matches if states.get(item.id) in (RunState.QUEUED, RunState.RUNNING)
        ]
        if building:
            version_id = building[0].id
            latest = self._builds.latest_build_run(version_id)
            assert latest is not None  # its latest build state was read above
            self._built(version_id, latest.id, waiting)
            return version_id
        version_id = matches[0].id if matches else self._new_version(play_set, dataset, expected)
        self._built(version_id, self._build_instance_version.execute(version_id).id, waiting)
        return version_id

    def _built(self, version_id: str, run_id: str, waiting: _Waiting) -> None:
        waiting.notify(BuildAwaited(version_id, run_id))
        ended = self._wait_for([run_id], waiting)[run_id]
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
        and queue its day run. The integrated fare is always sent, null when the day has none:
        a draft keeps the last sealed version's, which a scenario-1 day must not carry."""
        if version is None or version.status == "draft":
            goals: dict[str, Number | None] = {INTERMODAL_FARE: None, **day.goals}
            self._update_pricing_version.execute(version_id, goals)
        return self._run_pricing_version.execute(version_id).id

    def _rerun_unpriced(self, item: _StoredDay, waiting: _Waiting) -> str | None:
        """Run the unpriced slots again in time order, stopping at the first that does not end
        priced. A refused slot run is such a slot: its refusal is returned, so that one day
        that can no longer be run again (its graph changed, its date is not served) does not
        stop the report of every day of the set on each later call."""
        version_id = item.version_id
        for slot in self._pricing.slots_of(version_id):
            if slot.id in self._pricing.priced_slots(version_id):
                continue
            try:
                run = self._run_pricing_slot.execute(version_id, slot.time)
            except DomainError as refusal:
                return str(refusal)
            waiting.notify(SlotRerun(item.day.id, slot.time))
            self._wait_for([run.id], waiting)
            if slot.id not in self._pricing.priced_slots(version_id):
                return None
        return None

    def _wait_for(
        self,
        run_ids: Sequence[str],
        waiting: _Waiting,
        on_end: Callable[[str], None] | None = None,
    ) -> dict[str, Run]:
        """Read the runs every `PLAY_DATA_POLL_S` seconds until each has ended; `on_end` is
        called with a run's id at the read that finds it ended, in the order given."""
        ended: dict[str, Run] = {}
        pending = list(run_ids)
        while True:
            still: list[str] = []
            for run_id in pending:
                run = self._runs.get(run_id)
                if run is None:
                    raise RunNotFound(f"There is no run {run_id}.")
                if run.state not in FINISHED_STATES:
                    still.append(run_id)
                    continue
                ended[run_id] = run
                waiting.run_ended()
                if on_end is not None:
                    on_end(run_id)
            pending = still
            if not pending:
                return ended
            waiting.pause(len(pending))

    def _failed_slots(self, version_id: str) -> tuple[FailedSlot, ...]:
        return failed_slots(
            self._pricing.slot_ids(version_id),
            self._pricing.priced_slots(version_id),
            self._pricing.pricing_runs(version_id),
        )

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
            failed_slots=self._failed_slots(version_id),
            refusal=refusal,
        )
