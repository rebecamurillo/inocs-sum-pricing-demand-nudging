"""A failure whose reason names a number of hub pairs carries that number (story h2-3)."""

from pricing_demo.application.ports.step_executor import StepOutcome
from pricing_demo.infrastructure.pricing_model.stage_outcome import ExitStatus, outcome_of


def reported(code: str, values: dict[str, object]) -> dict[str, object]:
    return {"status": "failed", "failure_code": code, "values": values}


def test_a_reported_baseline_missing_carries_its_hub_pairs() -> None:
    outcome = outcome_of(reported("baseline_missing", {"n": 4}), ExitStatus(code=1), False, "", 5)

    assert outcome.failure_code == "baseline_missing"
    assert outcome.counts == {"hub_pairs": 4}


def test_another_reported_failure_carries_no_counts() -> None:
    outcome = outcome_of(
        reported("solver_no_solution", {"name": "INFEASIBLE"}), ExitStatus(code=1), False, "", 5
    )

    assert outcome.failure_code == "solver_no_solution"
    assert outcome.counts == {}


def test_a_failed_outcome_may_carry_counts() -> None:
    outcome = StepOutcome.failed("baseline_missing", "reason", counts={"hub_pairs": 2})

    assert (outcome.failure_code, outcome.counts) == ("baseline_missing", {"hub_pairs": 2})
    assert StepOutcome.failed("stage_error", "reason").counts == {}
