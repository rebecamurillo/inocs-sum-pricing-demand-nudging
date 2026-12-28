"""Story p1-4 review: a stored solve brought up to date with its tipping prices keeps its first
rows (`Solves.store`), so its tipping prices are those of the stored offered options, even when
the re-solve offers others (model-notes entry 39: options without travellers are the solver's
choice)."""

from dataclasses import replace
from pathlib import Path

import pytest

from pricing_demo.application.ports.pricing_solver import PricingSolver, SolveOutcome, SolveRequest
from pricing_demo.application.ports.step_executor import StopSignal
from pricing_demo.domain.runs import StepState
from pricing_demo.domain.solves import PT_BIKE
from tests.support.pricing_runs import PricingRig, model_step, slot_id_of


class OtherOffersSolver:
    """The inner solver's solve without its first `PT+Bike` row: another set of offers."""

    def __init__(self, inner: PricingSolver) -> None:
        self.inner = inner

    def solve(self, request: SolveRequest, stop: StopSignal) -> SolveOutcome:
        outcome = self.inner.solve(request, stop)
        assert outcome.solve is not None
        offers = [row for row in outcome.solve.rows if row.type == PT_BIKE]
        rows = tuple(row for row in outcome.solve.rows if row is not offers[0])
        return replace(outcome, solve=replace(outcome.solve, rows=rows))


@pytest.fixture
def rig(tmp_path: Path) -> PricingRig:
    return PricingRig(tmp_path)


def test_a_re_solve_prices_the_stored_offers_not_its_own(rig: PricingRig) -> None:
    first, second = rig.version(), rig.version(flat_price_per_ride_chf=2.5)
    rig.run(first)
    key = rig.rig.solves.solve_key_of(first, slot_id_of(first))
    assert key is not None
    # A solve stored before the tipping prices existed.
    rig.rig.solves._tipping.clear()
    rig.model._solver = OtherOffersSolver(rig.model._solver)

    again = rig.run(second)

    assert model_step(again).state is StepState.DONE
    stored = sorted(
        (row.origin_hub, row.destination_hub, row.arc_id)
        for row in rig.rig.solves.rows(key)
        if row.type == PT_BIKE
    )
    assert stored
    assert [
        (p.origin_hub, p.destination_hub, p.arc_id) for p in rig.rig.solves.tipping_prices_of(key)
    ] == stored
