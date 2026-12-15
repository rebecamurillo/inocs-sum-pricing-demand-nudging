"""A slot run again on another graph than its day run's fails its routes step `graph_changed`
(story h2-4 criterion 1): the re-run carries the day run's hash, and the worker checks it."""

from dataclasses import replace
from pathlib import Path
from typing import Any

import pytest

from pricing_demo.application.use_cases.list_pricing_version_slots import ListPricingVersionSlots
from pricing_demo.domain.build_plan import graph_manifest_sha256
from pricing_demo.domain.day_runs import GRAPH_CHANGED
from pricing_demo.domain.failure_codes import SOLVER_SIZE_LIMITED
from pricing_demo.domain.runs import RunState, StepName, StepState
from pricing_demo.domain.system_status import ComponentName, ComponentStatus
from tests.support.builds import MANIFEST
from tests.support.pricing_runs import SLOT, PricingRig
from tests.support.runs import T0


@pytest.mark.parametrize(
    "manifest",
    [{**MANIFEST, "gtfs_sha256": "1" * 64}, None],
    ids=["another graph", "no graph"],
)
def test_a_slot_rerun_on_another_graph_fails_its_routes_step_and_the_slot_stays_failed(
    tmp_path: Path, manifest: dict[str, Any] | None
) -> None:
    rig = PricingRig(tmp_path)
    rig.rig.reports.write(ComponentStatus.ready(ComponentName.TRIP_PLANNER), "w-1", T0)
    rig.settings.set_pricing_model(
        {"fail_at": {"step": "pricing_model", "code": SOLVER_SIZE_LIMITED}}
    )
    version = rig.version()
    day_run = rig.run(version)
    assert day_run.state is RunState.FAILED
    # The rig's worker records no hash at the claim: the day run's is seeded.
    rig.rig.runs.update(
        day_run.id,
        lambda run: replace(run, graph_manifest_sha256=graph_manifest_sha256(MANIFEST)),
    )
    rig.settings.set_pricing_model(None)
    queued = rig.rig.run_pricing_slot.execute(version, SLOT)
    rig.rig.sources.manifest = manifest

    assert rig.process.execute() is True

    rerun = rig.stored(queued.id)
    routes = rig.step(rerun, StepName.ROUTES)
    assert (routes.state, routes.failure_code) == (StepState.FAILED, GRAPH_CHANGED)
    assert rig.step(rerun, StepName.PRICING_MODEL).state is not StepState.DONE
    slots = ListPricingVersionSlots(rig.rig.pricing).execute(version)
    [(_, merged)] = slots.slots
    assert (merged.state, merged.priced, merged.run_id) == ("failed", False, queued.id)
    assert merged.failure is not None
    assert merged.failure.code == GRAPH_CHANGED
