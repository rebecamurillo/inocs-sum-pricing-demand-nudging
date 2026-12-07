"""What becomes of a running run whose worker stopped: queued again once, then failed."""

from dataclasses import replace
from datetime import datetime, timedelta

from pricing_demo.domain.day_runs import cancel_scoped_run, give_up_scoped_run
from pricing_demo.domain.runs import (
    Run,
    RunFailure,
    RunState,
    StepState,
    cancel_running,
    fail,
    is_scoped_pricing,
    requeue_after_interruption,
    transition_step,
)

STALE_AFTER = timedelta(seconds=60)
MAX_ATTEMPTS = 2
INTERRUPTED_CODE = "interrupted"
INTERRUPTED_REASON = "The run was interrupted twice by a stop of the runner"
STAGE_ERROR = "stage_error"


def is_stale(run: Run, now: datetime) -> bool:
    """A running run whose last heartbeat is more than 60 s old, or that never had one."""
    if run.state is not RunState.RUNNING:
        return False
    if run.heartbeat_at is None:
        return True
    return now - run.heartbeat_at > STALE_AFTER


def recover_interrupted(run: Run, now: datetime) -> Run:
    """Queue a stale run again for its second attempt; fail it when it is already on its second.

    A stale run the person asked to cancel is not queued again: it is cancelled, as a worker
    that saw the request would have done (done steps kept, the others cancelled; for a pricing
    run with a scope, one step stopped `run_cancelled`). A pricing run with a scope that is
    given up fails one step `interrupted` and ends by its slots.
    """
    if run.cancel_requested_at is not None:
        if is_scoped_pricing(run):
            return cancel_scoped_run(run, now)
        return cancel_running(run, now)
    if run.attempt < MAX_ATTEMPTS:
        return requeue_after_interruption(run)
    if is_scoped_pricing(run):
        return give_up_scoped_run(run, now, INTERRUPTED_CODE, INTERRUPTED_REASON)
    failed_step: str | None = None
    steps = []
    for item in run.steps:
        if item.state is StepState.RUNNING and failed_step is None:
            failed_step = item.step.value
            item = replace(transition_step(item, StepState.FAILED, now), reason=INTERRUPTED_REASON)
        steps.append(item)
    failure = RunFailure(step=failed_step, code=INTERRUPTED_CODE, reason=INTERRUPTED_REASON)
    return replace(fail(run, now, failure), steps=tuple(steps))
