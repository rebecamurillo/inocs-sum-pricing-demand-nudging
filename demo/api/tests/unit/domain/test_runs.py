from pricing_demo.domain.runs import RunKind, RunScope, RunState, is_scoped_pricing, was_claimed
from tests.support.runs import T0, make_run


def test_a_run_that_started_was_claimed() -> None:
    assert was_claimed(make_run("r1", state=RunState.RUNNING, started_at=T0))


def test_a_run_queued_again_after_a_restart_was_claimed() -> None:
    # The restart rule clears `started_at` and raises `attempt`.
    assert was_claimed(make_run("r1", started_at=None, attempt=2))


def test_a_run_never_started_on_its_first_attempt_was_never_claimed() -> None:
    assert not was_claimed(make_run("r1", started_at=None, attempt=1))


def test_only_a_pricing_run_with_a_scope_is_a_scoped_pricing_run() -> None:
    assert is_scoped_pricing(make_run("r1", kind=RunKind.PRICING))
    assert is_scoped_pricing(make_run("r1", kind=RunKind.PRICING, scope=RunScope.SLOT))
    assert not is_scoped_pricing(make_run("r1", kind=RunKind.PRICING, scope=None))
    assert not is_scoped_pricing(make_run("r1", kind=RunKind.SIMULATION))
    assert not is_scoped_pricing(make_run("r1"))
