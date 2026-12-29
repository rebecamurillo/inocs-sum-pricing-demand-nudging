"""`pricing-demo-worker play-data` as its operator sees it during a long run (p1 retrospective,
F5): the options of its wait, the progress and the "no worker" lines on stderr, the exit codes
of a stop and of an interruption, the list of the failed days with the way to run them again,
and the folders it writes to."""

import re
from pathlib import Path

import pytest

from pricing_demo.application.use_cases.export_play_set import ExportResult
from pricing_demo.application.use_cases.run_play_set import PlayDataWatch
from pricing_demo.domain.builds import ComponentUnavailable
from pricing_demo.domain.city_datasets import TripPlannerUnavailable
from pricing_demo.domain.play_bundle_size import FileSize
from pricing_demo.domain.play_data import (
    BuildAwaited,
    DayEnded,
    DaysStored,
    FailedSlot,
    NoWorkerRunning,
    NoWorkerSeen,
    PlayDataEvent,
    PlayDataReport,
    SlotRerun,
    WorkerSeenAgain,
)
from pricing_demo.domain.system_status import BlockingReason, ComponentName
from pricing_demo.infrastructure.config.settings import DEFAULT_PLAY_OUT_DIR
from pricing_demo.worker import main as worker_main
from tests.unit.worker.test_main import a_play_report, settings_for

NO_SOLUTION = FailedSlot("0900", "pricing_model", "solver_no_solution")
CHAINED = FailedSlot("1000", "pricing_model", "previous_slot_missing")


class Scripted:
    """A stand-in for `RunPlaySet`: it tells the watch the events given, then returns the
    report or raises the error."""

    def __init__(
        self,
        result: PlayDataReport | BaseException,
        events: tuple[PlayDataEvent, ...] = (),
    ) -> None:
        self.result = result
        self.events = events
        self.watches: list[PlayDataWatch | None] = []

    def execute(self, set_id: str, watch: PlayDataWatch | None = None) -> PlayDataReport:
        self.watches.append(watch)
        for event in self.events:
            assert watch is not None
            assert watch.notify is not None
            watch.notify(event)
        if isinstance(self.result, BaseException):
            raise self.result
        return self.result


def play_data(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, use_case: Scripted, *options: str
) -> int | None:
    monkeypatch.setattr(worker_main, "build_run_play_set", lambda s, e, d: use_case)

    class Exporting:
        def execute(self, set_id: str) -> ExportResult:
            return ExportResult("fixture-0123456789ab", str(tmp_path / "play" / "fixture-0123"))

    monkeypatch.setattr(worker_main, "build_export_play_set", lambda *args: Exporting())
    args = worker_main.parser().parse_args(
        [
            "play-data",
            "fixture",
            "--out-dir",
            str(tmp_path / "out"),
            "--bundle-dir",
            str(tmp_path / "play"),
            *options,
        ]
    )
    return worker_main.run_command(args, settings_for(tmp_path))


def test_the_wait_options_and_their_defaults() -> None:
    args = worker_main.parser().parse_args(["play-data", "fixture"])
    assert (args.no_worker_after, args.stop_without_worker) == (60.0, False)

    other = worker_main.parser().parse_args(
        ["play-data", "fixture", "--no-worker-after", "30", "--stop-without-worker"]
    )
    assert (other.no_worker_after, other.stop_without_worker) == (30.0, True)

    with pytest.raises(SystemExit):
        worker_main.parser().parse_args(["play-data", "fixture", "--no-worker-after", "0"])


def test_the_use_case_gets_the_wait_options(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    use_case = Scripted(a_play_report())

    code = play_data(
        monkeypatch, tmp_path, use_case, "--no-worker-after", "30", "--stop-without-worker"
    )

    (watch,) = use_case.watches
    assert code == 0
    assert watch is not None
    assert (watch.no_worker_after_s, watch.stop_without_worker) == (30.0, True)

    default = Scripted(a_play_report())
    play_data(monkeypatch, tmp_path, default)
    (watch,) = default.watches
    assert watch is not None
    assert (watch.no_worker_after_s, watch.stop_without_worker) == (60.0, False)


def test_progress_goes_to_stderr_with_the_elapsed_time_and_stdout_keeps_its_lines(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    events: tuple[PlayDataEvent, ...] = (
        BuildAwaited("play-fixture.v1", "run-1"),
        DaysStored(total=3, finished=1, to_rerun=1, awaited=1),
        DayEnded(2, 3, "d1-8", (), ()),
        SlotRerun("d1-0", "0900"),
        DayEnded(3, 3, "d1-0", (NO_SOLUTION, CHAINED), ("d1-0",)),
    )

    code = play_data(monkeypatch, tmp_path, Scripted(a_play_report(), events))

    captured = capsys.readouterr()
    assert code == 0
    out = tmp_path / "out" / "fixture" / "runs.json"
    assert captured.out == (
        f"d1-0 succeeded play-fixture.v1.A\n{out}\n{tmp_path / 'play' / 'fixture-0123'}\n"
    )
    lines = captured.err.splitlines()
    assert len(lines) == 5
    for line in lines:
        assert re.match(r"^\[0:00:0\d\] ", line), line
    told = [line.split("] ", 1)[1] for line in lines]
    assert told == [
        "Waiting for the build of the city instance version play-fixture.v1 (run run-1).",
        "3 days: 1 already finished, not computed again; 1 with unpriced slots, run again; "
        "1 queued or running, waited for.",
        "2 of 3 days done. d1-8 succeeded.",
        "d1-0: the unpriced slot 0900 is run again.",
        "3 of 3 days done. d1-0 failed (0900 pricing_model solver_no_solution; "
        "1000 pricing_model previous_slot_missing). Failed so far: d1-0.",
    ]


def test_the_elapsed_time_is_hours_minutes_seconds(capsys: pytest.CaptureFixture[str]) -> None:
    times = iter([100.0, 100.0 + 2 * 3600 + 5 * 60 + 9])

    watch = worker_main.play_data_watch(60.0, False, now=lambda: next(times))
    assert watch.notify is not None
    watch.notify(DayEnded(1, 2, "d1-0", (), ()))

    assert capsys.readouterr().err == "[2:05:09] 1 of 2 days done. d1-0 succeeded.\n"


def test_no_worker_is_said_with_the_way_to_start_one(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    events: tuple[PlayDataEvent, ...] = (NoWorkerSeen(60.0, 56), WorkerSeenAgain())

    code = play_data(monkeypatch, tmp_path, Scripted(a_play_report(), events))

    first, second = (line.split("] ", 1)[1] for line in capsys.readouterr().err.splitlines())
    assert code == 0
    assert first == (
        "No worker seems to be running: none has reported for 60 s and 56 runs wait. "
        "Start one in another terminal, from demo/: make worker. Still waiting; Ctrl-C stops "
        "this command, the runs stay queued, and the same command resumes them."
    )
    assert second == "A worker reports again."


def test_a_stop_without_a_worker_exits_four_and_says_how_to_resume(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    code = play_data(
        monkeypatch, tmp_path, Scripted(NoWorkerRunning(60.0, 56)), "--stop-without-worker"
    )

    captured = capsys.readouterr()
    assert (code, captured.out) == (4, "")
    assert captured.err == (
        "No worker has reported for 60 s while 56 runs wait.\n"
        "No worker seems to be running. Start one in another terminal, from demo/: make worker. "
        "Then run the same command again: the runs already queued stay queued, and a day that "
        "has finished is not computed again.\n"
    )
    assert not (tmp_path / "out").exists()


def test_an_interruption_exits_130_and_says_how_to_resume(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    code = play_data(monkeypatch, tmp_path, Scripted(KeyboardInterrupt()))

    captured = capsys.readouterr()
    assert (code, captured.out) == (130, "")
    assert captured.err == (
        "Interrupted. The runs already queued stay queued and a running worker goes on with "
        "them. Run the same command again to resume: a day that has finished is not computed "
        "again.\n"
    )
    assert not (tmp_path / "out").exists()


def test_the_failed_days_are_listed_with_the_way_to_run_them_again(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    code = play_data(monkeypatch, tmp_path, Scripted(a_play_report(NO_SOLUTION, CHAINED)))

    captured = capsys.readouterr()
    assert code == 3
    assert captured.err == (
        "1 of 1 days failed:\n"
        "  d1-0: 0900 pricing_model solver_no_solution; 1000 pricing_model "
        "previous_slot_missing\n"
        "The other days are stored and are not computed again. To run only the unpriced slots "
        "of the failed days again, run the same command again (make play-data SET=fixture): "
        "it runs them one at a time in time order, and writes the bundle once every day has "
        "succeeded.\n"
    )


def test_a_refusal_for_want_of_a_runner_says_how_to_start_the_worker(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    error = ComponentUnavailable(
        [BlockingReason(ComponentName.RUNNER, "No runner has reported in the last 30 s.")]
    )

    code = play_data(monkeypatch, tmp_path, Scripted(error))

    captured = capsys.readouterr()
    assert code == 1
    assert captured.err == (
        f"{error}\n"
        "No worker seems to be running. Start one in another terminal, from demo/: make worker. "
        "Then run the same command again: the runs already queued stay queued, and a day that "
        "has finished is not computed again.\n"
    )

    # Another component: the reason is the refusal's own, nothing is added.
    solver = ComponentUnavailable([BlockingReason(ComponentName.SOLVER, "No licence.")])
    play_data(monkeypatch, tmp_path, Scripted(solver))
    assert capsys.readouterr().err == f"{solver}\n"


@pytest.mark.parametrize("reporting", [False, True])
def test_a_trip_planner_refusal_names_the_worker_only_when_none_reports(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
    reporting: bool,
) -> None:
    # The trip planner's state is what the worker last reported: without a worker it reads
    # "not ready" whatever the trip planner does.
    monkeypatch.setattr(worker_main, "worker_is_reporting", lambda engine: reporting)

    code = play_data(monkeypatch, tmp_path, Scripted(TripPlannerUnavailable()))

    lines = capsys.readouterr().err.splitlines()
    assert code == 1
    assert lines[0] == "The trip planner is not ready."
    assert (len(lines), any("make worker" in line for line in lines)) == (
        (1, False) if reporting else (2, True)
    )


SIZES = {
    "manifest.json": FileSize(100, 40),
    "city.json": FileSize(200, 50),
    "days.json": FileSize(300, 60),
    "day-flat.json": FileSize(60_000_000, 70),
}
SIZE_REPORT = (
    "Size of the bundle fixture-0123456789ab (gzip: level 6, as the site serves it):\n"
    "  files: 4\n"
    "  total: 60,000,600 bytes raw, 220 gzip\n"
    "  first paint (manifest.json + city.json + days.json): 150 gzip\n"
    "  largest day file (day-flat.json): 60,000,000 raw, 70 gzip\n"
    "  geometry.json: absent\n"
    "  pairs.json: absent\n"
    "Warning: day-flat.json is 60,000,000 bytes raw, over 50 MB. GitHub refuses a file over "
    "100 MB.\n"
)


@pytest.mark.parametrize("command", ["play-data", "play-export"])
def test_a_successful_export_prints_the_size_report_on_stderr(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
    command: str,
) -> None:
    folder = tmp_path / "play" / "fixture-0123456789ab"

    class Exporting:
        def execute(self, set_id: str) -> ExportResult:
            return ExportResult("fixture-0123456789ab", str(folder), SIZES)

    monkeypatch.setattr(
        worker_main, "build_run_play_set", lambda s, e, d: Scripted(a_play_report())
    )
    monkeypatch.setattr(worker_main, "build_export_play_set", lambda *args: Exporting())
    out_option = "--out-dir" if command == "play-data" else "--play-data-dir"

    code = worker_main.run_command(
        worker_main.parser().parse_args(
            [command, "fixture", out_option, str(tmp_path / "out"), "--bundle-dir", str(tmp_path)]
        ),
        settings_for(tmp_path),
    )

    captured = capsys.readouterr()
    assert code == 0
    # The size never refuses the export: the folder is still the last line of stdout.
    assert captured.out.splitlines()[-1] == str(folder)
    assert captured.err == SIZE_REPORT


def test_another_out_dir_leaves_the_default_folder_untouched(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    def state(folder: Path) -> list[tuple[str, int, int]] | None:
        if not folder.exists():
            return None
        return [
            (str(path.relative_to(folder)), path.stat().st_mtime_ns, path.stat().st_size)
            for path in sorted(folder.rglob("*"))
        ]

    # The folder of the checkout, whatever it holds, and a stand-in that does not exist yet.
    before = state(DEFAULT_PLAY_OUT_DIR)
    stand_in = tmp_path / "default-out"
    monkeypatch.setattr(worker_main, "DEFAULT_PLAY_OUT_DIR", stand_in)
    assert worker_main.parser().parse_args(["play-data", "fixture"]).out_dir == stand_in
    exported: list[tuple[Path, ...]] = []
    monkeypatch.setattr(
        worker_main, "build_run_play_set", lambda s, e, d: Scripted(a_play_report())
    )

    class Exporting:
        def execute(self, set_id: str) -> ExportResult:
            return ExportResult("fixture-0123456789ab", str(tmp_path / "play" / "fixture-0123"))

    def export(settings: object, engine: object, *folders: Path) -> Exporting:
        exported.append(folders)
        return Exporting()

    monkeypatch.setattr(worker_main, "build_export_play_set", export)
    other = tmp_path / "elsewhere"

    code = worker_main.run_command(
        worker_main.parser().parse_args(
            ["play-data", "fixture", "--out-dir", str(other), "--bundle-dir", str(tmp_path / "b")]
        ),
        settings_for(tmp_path),
    )

    assert code == 0
    assert (other / "fixture" / "runs.json").is_file()
    assert not stand_in.exists()
    assert state(DEFAULT_PLAY_OUT_DIR) == before
    # The export that follows reads the report where this call wrote it.
    ((_, _, play_data_root),) = exported
    assert play_data_root == other
