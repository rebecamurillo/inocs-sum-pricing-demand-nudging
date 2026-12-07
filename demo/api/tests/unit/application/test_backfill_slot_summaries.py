"""The backfill of the slot summaries: every priced slot with both simulations under the current
rule and no current row gets one, once; a slot that cannot be read is skipped and reported."""

from collections.abc import Callable
from pathlib import Path

import pytest

from pricing_demo.application.ports.traveller_simulation import TravellerSimulation
from pricing_demo.application.use_cases.backfill_slot_summaries import (
    BackfillResult,
    BackfillSlotSummaries,
)
from pricing_demo.application.use_cases.recover_interrupted_runs import RecoverInterruptedRuns
from pricing_demo.application.use_cases.run_worker import RunWorker
from pricing_demo.domain.slot_summary import SLOT_SUMMARY_DERIVATION_VERSION, SlotSummary
from pricing_demo.domain.traveller_simulation import BalancedScore
from tests.support.pricing_runs import PricingRig, slot_id_of
from tests.support.reporting import REPORT_EVERY, quiet_fingerprint, quiet_report
from tests.support.runs import T0
from tests.unit.application.test_worker_loop import ConstantsRig


@pytest.fixture
def rig(tmp_path: Path) -> PricingRig:
    return PricingRig(tmp_path)


def backfill(
    rig: PricingRig, rule: Callable[[], TravellerSimulation] = BalancedScore
) -> BackfillSlotSummaries:
    memory = rig.rig
    return BackfillSlotSummaries(
        rule,
        memory.instances,
        memory.pricing,
        memory.artifacts,
        memory.read_model,
        memory.solves,
        memory.simulations,
        memory.route_failures,
        memory.runs,
        memory.slot_summaries,
        memory.clock,
    )


def rows(rig: PricingRig, slot_ids: list[str], rule_version: int = 1) -> dict[str, SlotSummary]:
    return rig.rig.slot_summaries.current(
        slot_ids, SLOT_SUMMARY_DERIVATION_VERSION, "balanced-score", rule_version
    )


def priced_without_rows(rig: PricingRig, count: int) -> list[str]:
    """`count` versions, each run to a priced slot, whose summary rows are then removed, as
    for slots priced before the summaries existed. Returns their slot ids."""
    slots = []
    for index in range(count):
        version = rig.version(cost_bike_chf=1.0 + index / 10)
        rig.run(version)
        slots.append(slot_id_of(version))
    rig.rig.slot_summaries.drop_slots(slots)
    assert rows(rig, slots) == {}
    return slots


def test_the_backfill_writes_the_missing_rows(rig: PricingRig) -> None:
    slots = priced_without_rows(rig, 2)

    result = backfill(rig).execute()

    assert result == BackfillResult(2, [])
    assert set(rows(rig, slots)) == set(slots)


def test_the_backfill_writes_the_row_step_5b_writes(rig: PricingRig) -> None:
    version = rig.version()
    rig.run(version)
    slot = slot_id_of(version)
    written = rows(rig, [slot])[slot]
    rig.rig.slot_summaries.drop_slots([slot])

    backfill(rig).execute()

    assert rows(rig, [slot])[slot].record() == written.record()


def test_a_second_backfill_writes_nothing(rig: PricingRig) -> None:
    slots = priced_without_rows(rig, 1)
    use_case = backfill(rig)
    use_case.execute()
    first = rig.rig.slot_summaries.all()

    again = use_case.execute()

    assert again == BackfillResult(0, [])
    assert rig.rig.slot_summaries.all() == first
    assert set(rows(rig, slots)) == set(slots)


def test_a_slot_with_a_current_row_is_left_as_it_is(rig: PricingRig) -> None:
    version = rig.version()
    rig.run(version)
    before = rig.rig.slot_summaries.all()

    assert backfill(rig).execute() == BackfillResult(0, [])
    assert rig.rig.slot_summaries.all() == before


def test_a_slot_priced_only_under_an_earlier_rule_gets_no_row(rig: PricingRig) -> None:
    (slot,) = priced_without_rows(rig, 1)

    result = backfill(rig, lambda: BalancedScore(0.6, 0.4, rule_version=2)).execute()

    assert result == BackfillResult(0, [])
    assert rows(rig, [slot], rule_version=2) == {}
    assert rows(rig, [slot]) == {}


def test_a_slot_under_the_same_rule_version_with_other_parameters_gets_no_row(
    rig: PricingRig,
) -> None:
    (slot,) = priced_without_rows(rig, 1)

    result = backfill(rig, lambda: BalancedScore(0.6, 0.4)).execute()

    assert result == BackfillResult(0, [])
    assert rows(rig, [slot]) == {}


def test_an_unreadable_slot_is_skipped_and_reported_and_the_others_are_written(
    rig: PricingRig, caplog: pytest.LogCaptureFixture
) -> None:
    broken, good = priced_without_rows(rig, 2)
    # Its instance is no longer linked: its stored inputs cannot be read.
    rig.rig.artifacts.drop_slot_links([broken])

    result = backfill(rig).execute()

    assert result.written == 1
    assert [slot for slot, _ in result.skipped] == [broken]
    assert "instance" in result.skipped[0][1]
    assert set(rows(rig, [broken, good])) == {good}
    assert broken in caplog.text


def test_a_version_not_priced_gets_no_row(rig: PricingRig) -> None:
    version = rig.version()

    assert backfill(rig).execute() == BackfillResult(0, [])
    assert rows(rig, [slot_id_of(version)]) == {}


def worker_with(constants: ConstantsRig, use_case: BackfillSlotSummaries) -> RunWorker:
    return RunWorker(
        constants.identity,
        constants.workers,
        RecoverInterruptedRuns(constants.runs, constants.clock),
        constants.process,
        quiet_report(constants.clock),
        REPORT_EVERY,
        constants.clock,
        constants.waiter,
        quiet_fingerprint(constants.clock),
        collect=constants.collect,  # type: ignore[arg-type]
        backfill_slot_summaries=use_case,
    )


def test_the_worker_writes_the_missing_rows_at_its_start(rig: PricingRig) -> None:
    slots = priced_without_rows(rig, 1)
    constants = ConstantsRig()

    worker_with(constants, backfill(rig)).start()

    assert set(rows(rig, slots)) == set(slots)
    assert constants.collect.calls == [T0]


def test_at_worker_start_an_unreadable_slot_is_logged_and_the_worker_starts(
    rig: PricingRig, caplog: pytest.LogCaptureFixture
) -> None:
    broken, good = priced_without_rows(rig, 2)
    rig.rig.artifacts.drop_slot_links([broken])
    constants = ConstantsRig()
    worker = worker_with(constants, backfill(rig))

    worker.start()

    assert broken in caplog.text
    assert set(rows(rig, [broken, good])) == {good}
    # Started: the collection that follows the backfills ran.
    assert constants.collect.calls == [T0]


class FailingBackfill(BackfillSlotSummaries):
    def execute(self) -> BackfillResult:
        raise RuntimeError("the versions cannot be listed")


def test_a_backfill_that_fails_is_logged_and_the_worker_goes_on(
    rig: PricingRig, caplog: pytest.LogCaptureFixture
) -> None:
    constants = ConstantsRig()
    memory = rig.rig
    failing = FailingBackfill(
        BalancedScore,
        memory.instances,
        memory.pricing,
        memory.artifacts,
        memory.read_model,
        memory.solves,
        memory.simulations,
        memory.route_failures,
        memory.runs,
        memory.slot_summaries,
        memory.clock,
    )

    worker_with(constants, failing).start()

    assert "slot summaries" in caplog.text
    assert constants.collect.calls == [T0]
