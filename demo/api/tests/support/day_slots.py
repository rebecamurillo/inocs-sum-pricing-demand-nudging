"""A day of thirteen slots, 06:00 to 18:00 every hour, whose 09:00 slot failed: the version
the slot resolution of the three result routes and the `priced` of `/slots` are pinned on
(story h4-1, criterion 1)."""

from collections.abc import Mapping
from dataclasses import replace
from datetime import date, timedelta

from pricing_demo.application.use_cases.list_pricing_version_slots import ListPricingVersionSlots
from pricing_demo.domain.build_plan import graph_manifest_sha256
from pricing_demo.domain.day_runs import SOLVER_NO_SOLUTION
from pricing_demo.domain.pricing_versions import DraftDay, DraftSlot, new_draft_goals
from pricing_demo.domain.runs import Run
from pricing_demo.domain.slots import slot_time
from pricing_demo.domain.system_status import ComponentName, ComponentStatus
from pricing_demo.domain.traveller_simulation import BalancedScore
from tests.support.builds import MANIFEST
from tests.support.pricing_runs import INSTANCE_VERSION
from tests.support.results import ResultRig
from tests.support.runs import T0
from tests.support.simulations import simulate_under

TIMES = tuple(f"{hour:02d}00" for hour in range(6, 19))
FAILED = "0900"
THIRTEEN_SLOTS = DraftDay(
    date(2025, 3, 10),
    TIMES[0],
    TIMES[-1],
    60,
    tuple(DraftSlot(time, 100, time == TIMES[-1]) for time in TIMES),
)


def _pricing_model(rig: ResultRig) -> dict[str, object]:
    """The fake pricing model's settings without a failure: the rig's route failures kept."""
    found = rig.settings.read().get("pricing_model")
    settings = dict(found) if isinstance(found, Mapping) else {}
    settings.pop("fail_at", None)
    return settings


def fail_slot(rig: ResultRig, time: str | None) -> None:
    """The fake solver finds no solution for that slot (every slot when None)."""
    rig.settings.set_pricing_model(
        {
            **_pricing_model(rig),
            "fail_at": {"step": "pricing_model", "code": SOLVER_NO_SOLUTION, "slot": time},
        }
    )


def succeed(rig: ResultRig) -> None:
    rig.settings.set_pricing_model(_pricing_model(rig))


def a_day_run(rig: ResultRig, failed: str | None) -> tuple[str, Run]:
    """A sealed version of the thirteen slots whose day run ended, `failed` failing (every slot
    when None); the trip planner reported and the day run carrying its manifest hash, so a
    failed slot can run again."""
    version = rig.rig.pricing.create_draft(
        INSTANCE_VERSION, None, new_draft_goals(None), THIRTEEN_SLOTS, None, T0
    ).id
    fail_slot(rig, failed)
    day_run = rig.run(version)
    succeed(rig)
    rig.rig.reports.write(ComponentStatus.ready(ComponentName.TRIP_PLANNER), "w-1", T0)
    rig.rig.runs.update(
        day_run.id,
        lambda run: replace(run, graph_manifest_sha256=graph_manifest_sha256(MANIFEST)),
    )
    return version, rig.stored(day_run.id)


def a_day_with_0900_failed(rig: ResultRig) -> str:
    return a_day_run(rig, FAILED)[0]


def a_day_with_no_priced_slot(rig: ResultRig) -> str:
    return a_day_run(rig, None)[0]


def rerun_failing(rig: ResultRig, version: str, time: str) -> Run:
    """Run the slot again and have it fail again."""
    fail_slot(rig, time)
    run = rig.rig.run_pricing_slot.execute(version, time)
    assert rig.process.execute() is True
    succeed(rig)
    return rig.stored(run.id)


def simulate_under_a_later_rule(rig: ResultRig, version: str, time: str) -> None:
    """Simulate the slot again, both schemes, under a later rule version: the slot stays priced
    (its earlier rule's pair still counts) and its result reads the later simulations."""
    later = rig.rig.clock.now() + timedelta(seconds=1)
    simulate_under(
        rig.rig.simulations,
        version,
        f"{version}.{time}",
        BalancedScore(0.6, 0.4, rule_version=2),
        created_at=later,
    )


def slots_priced(rig: ResultRig, version: str) -> list[str]:
    """The `HHMM` of each slot `GET …/slots` reads as priced, in time order."""
    listed = ListPricingVersionSlots(rig.rig.pricing, rig.rig.solves).execute(version)
    return [slot_time(slot.id) for slot, state in listed.slots if state.priced]
