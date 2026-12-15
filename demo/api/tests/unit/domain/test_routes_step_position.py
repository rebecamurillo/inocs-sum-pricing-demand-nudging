from pricing_demo.domain.runs import RunKind, StepName, routes_step_position
from tests.support.runs import make_run, step

VERSION = "geneva-3km.v1.A"


def day_run(*times: str):  # type: ignore[no-untyped-def]
    steps = []
    for index, time in enumerate(times):
        slot = f"{VERSION}.{time}"
        steps.append(step(4 * index + 1, StepName.ROUTES, slot=slot))
        steps.append(step(4 * index + 2, StepName.TRAVELLERS_AND_BIKES, slot=slot))
        steps.append(step(4 * index + 3, StepName.PRICING_MODEL, slot=slot))
        steps.append(step(4 * index + 4, StepName.TRAVELLER_SIMULATION, slot=slot))
    return make_run("r-day", kind=RunKind.PRICING, subject_id=VERSION, steps=tuple(steps))


def test_a_build_answers_the_routes_step_number() -> None:
    build = make_run("r-build")

    assert routes_step_position(build, "08:00") == 3
    assert routes_step_position(build, None) == 3


def test_a_day_run_answers_the_routes_step_of_the_slot_at_the_routing_time() -> None:
    assert routes_step_position(day_run("0700", "0800"), "08:00") == 5
    assert routes_step_position(day_run("0700", "0800"), "07:00") == 1


def test_a_day_run_without_a_routing_time_answers_none() -> None:
    assert routes_step_position(day_run("0800"), None) is None


def test_no_matching_routes_step_answers_none() -> None:
    assert routes_step_position(day_run("0800"), "09:00") is None
