from pricing_demo.domain.read_model import RouteFailure
from tests.support.runs import T0
from tests.unit.application.test_run_build_step import ROUTES, Rig, day_run, slot_of


def test_a_refused_routes_attempt_does_not_keep_an_earlier_attempts_failures() -> None:
    rig = Rig()
    run = day_run(rig)
    rig.builds.sources.manifest = {"gtfs_sha256": "1" * 64}
    earlier = RouteFailure("H1", "H2", "pt_bike", "technical", "earlier attempt", 4)
    # The slot's routes step is at position 1 of the day run.
    rig.builds.route_failures.add(run.id, 1, slot_of(run), earlier, T0)

    outcome = rig.execute(run, ROUTES)

    assert outcome.failure_code == "timetable_mismatch"
    assert rig.builds.route_failures.of_step(run.id, 1) == []
