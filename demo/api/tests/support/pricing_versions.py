"""Pricing versions for the tests: stored rows in PostgreSQL, a built version in memory."""

import math
from collections.abc import Sequence
from dataclasses import replace
from datetime import date, datetime

from sqlalchemy import Engine, insert, select, update

from pricing_demo.application.ports.artifacts import Artifact, StoredFile
from pricing_demo.domain.city_instances import InstanceVersion
from pricing_demo.domain.pricing_versions import (
    DraftDay,
    DraftSlot,
    PricingVersion,
    VersionDay,
    new_draft_goals,
    pricing_version_id,
)
from pricing_demo.domain.runs import RunKind, RunState, StepName
from pricing_demo.domain.solves import Solve, SolveProvenance, SolveQuality, SolveRow
from pricing_demo.domain.traveller_simulation import BalancedScore
from pricing_demo.infrastructure.fakes.package_fingerprints import FAKE_FINGERPRINT
from pricing_demo.infrastructure.persistence.package_fingerprints import (
    PostgresPackageFingerprints,
)
from pricing_demo.infrastructure.persistence.pricing_versions import (
    pricing_version_values,
    slot_values,
)
from pricing_demo.infrastructure.persistence.solves import PostgresSolves
from pricing_demo.infrastructure.persistence.tables import (
    pricing_version_slots,
    pricing_versions,
)
from tests.support.builds import MemoryBuilds
from tests.support.instances import ensure_instance_versions
from tests.support.runs import T0, later, make_run
from tests.support.simulations import simulate_under

# The day of one slot at the fake data set's routing moment: what a period was.
ONE_SLOT_DAY = DraftDay(date(2025, 3, 10), "0830", "0830", 60, (DraftSlot("0830", 100, True),))


def insert_pricing_version(
    engine: Engine,
    instance_version_id: str = "geneva-3km.v1",
    letter: str = "A",
    status: str = "draft",
    **goals: float,
) -> str:
    """Store a pricing version with the day `ONE_SLOT_DAY` (and the instance version it needs);
    returns its id. Its one slot is `{id}.0830`. A sealed version is stored as a draft with its
    slot, then sealed: the database refuses a slot of a sealed version."""
    ensure_instance_versions(engine, [instance_version_id])
    day = ONE_SLOT_DAY
    version = PricingVersion(
        id=pricing_version_id(instance_version_id, letter),
        instance_version_id=instance_version_id,
        letter=letter,
        name=f"Version {letter}",
        status="draft",
        based_on_id=None,
        goals=new_draft_goals(None).replacing(goals),
        created_at=T0,
        day=VersionDay(day.date, day.from_, day.to, day.every),
    )
    with engine.begin() as connection:
        connection.execute(insert(pricing_versions).values(pricing_version_values(version)))
        connection.execute(insert(pricing_version_slots), slot_values(version.id, day.slots))
        if status == "sealed":
            connection.execute(
                update(pricing_versions)
                .where(pricing_versions.c.id == version.id)
                .values(status="sealed", sealed_at=T0)
            )
    return version.id


def insert_day_version(
    engine: Engine, instance_version_id: str, letter: str, times: Sequence[str], pairs: int
) -> str:
    """Store a sealed pricing version whose day has one slot at each of `times` (every 60 min),
    each slot pointing to one shared solve with a solution over `pairs` hub pairs (one offered
    PT + bike option each); returns its id. Its slots are `{id}.{time}`."""
    ensure_instance_versions(engine, [instance_version_id])
    version = PricingVersion(
        id=pricing_version_id(instance_version_id, letter),
        instance_version_id=instance_version_id,
        letter=letter,
        name=f"Version {letter}",
        status="draft",
        based_on_id=None,
        goals=new_draft_goals(None),
        created_at=T0,
        day=VersionDay(date(2025, 3, 10), times[0], times[-1], 60),
    )
    slots = [DraftSlot(time, 100, time == times[-1]) for time in times]
    with engine.begin() as connection:
        connection.execute(insert(pricing_versions).values(pricing_version_values(version)))
        connection.execute(insert(pricing_version_slots), slot_values(version.id, slots))
        connection.execute(
            update(pricing_versions)
            .where(pricing_versions.c.id == version.id)
            .values(status="sealed", sealed_at=T0)
        )
    PostgresPackageFingerprints(engine).record(FAKE_FINGERPRINT, T0)
    solves = PostgresSolves(engine)
    key = f"day-solve-{version.id}"
    hubs = math.ceil(math.sqrt(pairs)) + 1
    ends = [(a, b) for a in range(hubs) for b in range(hubs) if a != b][:pairs]
    rows = tuple(
        SolveRow(f"b{index}", f"H{a}", f"H{b}", "PT+Bike", 0.0, 1.0, 0.8, 0.8, 0.0, 0.0)
        for index, (a, b) in enumerate(ends)
    )
    solve = Solve(_a_solution().quality, _a_solution().provenance, rows, ())
    first, *others = [f"{version.id}.{time}" for time in times]
    solves.store(_solve_artifact(key), solve, version.id, first, T0)
    for slot in others:
        solves.link_stored(key, version.id, slot, T0)
    return version.id


def ensure_pricing_version(engine: Engine, pricing_version: str) -> None:
    """Store the pricing version an id `{instance version}.{letter}` names, if it is not."""
    instance_version, letter = pricing_version.rsplit(".", 1)
    with engine.connect() as connection:
        known = connection.execute(
            select(pricing_versions.c.id).where(pricing_versions.c.id == pricing_version)
        ).scalar()
    if known is None:
        insert_pricing_version(engine, instance_version, letter, status="sealed")


def built_in_memory(rig: MemoryBuilds, state: RunState = RunState.SUCCEEDED) -> InstanceVersion:
    """The rig's draft, sealed, with a build run that ended in `state`."""
    draft = rig.add_draft()
    rig.instances.seal(draft.id, T0)
    rig.runs.add(make_run("build-1", subject_id=draft.id, state=state, queued_at=later(1)))
    sealed = rig.instances.get_version(draft.id)
    assert sealed is not None
    return sealed


def sealed_pricing_version(
    rig: MemoryBuilds, version_id: str, run_state: RunState, priced: bool = False
) -> None:
    """Seal a pricing version of the rig and give it a day run in `run_state`, claimed unless it
    is queued. With `priced`, every slot of the version is priced: a solve with a solution and
    the two simulations under rule v1."""
    rig.pricing.seal(version_id, datetime(2026, 11, 27, tzinfo=T0.tzinfo))
    rig.runs.add(
        make_run(
            f"pricing-{version_id}",
            kind=RunKind.PRICING,
            subject_id=version_id,
            state=run_state,
            queued_at=later(2),
            started_at=None if run_state is RunState.QUEUED else later(3),
        )
    )
    if not priced:
        return
    for slot in rig.pricing.slot_ids(version_id):
        price_slot(rig, version_id, slot)


def price_slot(
    rig: MemoryBuilds,
    version_id: str,
    slot_id: str,
    rule: BalancedScore | None = None,
    schemes: tuple[str, ...] = ("model_prices", "flat"),
    solution: bool = True,
    rows: Sequence[SolveRow] | None = None,
) -> None:
    """Give one slot of a version of the rig a solve (with a solution unless `solution` is
    false, with `rows` when given) and a simulation of each scheme named under `rule`
    (`balanced-score` v1)."""
    key = f"solve-{slot_id}"
    solve = _a_solution()
    solve = Solve(
        replace(solve.quality, sol_count=solve.quality.sol_count if solution else 0),
        solve.provenance,
        solve.rows if rows is None else tuple(rows),
        (),
    )
    rig.solves.store(_solve_artifact(key), solve, version_id, slot_id, T0)
    if schemes:
        simulate_under(rig.simulations, version_id, slot_id, rule or BalancedScore(), schemes)


def _solve_artifact(key: str) -> Artifact:
    return Artifact(
        input_key=key,
        step=StepName.PRICING_MODEL,
        inputs={"step": "pricing_model"},
        files=(StoredFile("solution.json", "ab" * 32, 10),),
        path=f"artifacts/pricing_model/{key}",
        package_fingerprint=FAKE_FINGERPRINT.fingerprint,
        created_at=T0,
    )


def _a_solution() -> Solve:
    """A solve with one solution and one row."""
    return Solve(
        SolveQuality(2, "OPTIMAL", 12.5, 0.0, 1.5, 1, False),
        SolveProvenance(
            "11.0.3", "full", {}, FAKE_FINGERPRINT.fingerprint, "0.1.0", "c" * 64, "linux"
        ),
        (SolveRow("1b", "A", "B", "PT+Bike", 1.0, 4.0, 1.5, 3.5, 0.0, 0.0),),
        (),
    )
