"""The SlotSummaries port: one suite, run against the fake and the PostgreSQL adapter."""

from collections.abc import Callable, Iterator
from dataclasses import dataclass

import pytest
from sqlalchemy import Engine

from pricing_demo.application.ports.slot_summaries import SlotSummaries
from pricing_demo.domain.slot_summary import SLOT_SUMMARY_DERIVATION_VERSION
from pricing_demo.infrastructure.fakes.slot_summaries import InMemorySlotSummaries
from tests.support.runs import later
from tests.support.simulations import summary_row

INSTANCE_VERSION = "geneva-3km.v1"
DERIVATION = SLOT_SUMMARY_DERIVATION_VERSION


@dataclass
class Env:
    summaries: SlotSummaries
    # A stored version's one slot, a new one at each call.
    new_slot: Callable[[str], str]


@pytest.fixture(
    params=[
        pytest.param("fake", id="fake"),
        pytest.param("postgres", id="postgres", marks=pytest.mark.integration),
    ]
)
def env(request: pytest.FixtureRequest) -> Iterator[Env]:
    if request.param == "fake":
        yield Env(InMemorySlotSummaries(), lambda letter: f"{INSTANCE_VERSION}.{letter}.0830")
        return
    from pricing_demo.infrastructure.persistence.slot_summaries import PostgresSlotSummaries
    from tests.support.pricing_versions import insert_pricing_version

    engine: Engine = request.getfixturevalue("migrated_database")

    def new_slot(letter: str) -> str:
        return f"{insert_pricing_version(engine, INSTANCE_VERSION, letter)}.0830"

    yield Env(PostgresSlotSummaries(engine), new_slot)


def test_a_put_row_is_the_current_row_of_its_slot(env: Env) -> None:
    slot = env.new_slot("A")
    row = summary_row(slot)

    env.summaries.put(row)

    assert env.summaries.current([slot], DERIVATION, "balanced-score", 1) == {slot: row}


def test_a_row_whose_key_is_stored_is_left_as_it_is(env: Env) -> None:
    slot = env.new_slot("A")
    env.summaries.put(summary_row(slot, mean=0.75))

    env.summaries.put(summary_row(slot, mean=1.5, created_at=later(60)))

    found = env.summaries.current([slot], DERIVATION, "balanced-score", 1)[slot]
    assert found == summary_row(slot, mean=0.75)


def test_current_reads_only_the_named_derivation_and_rule(env: Env) -> None:
    first, second = env.new_slot("A"), env.new_slot("B")
    env.summaries.put(summary_row(first, rule_version=1))
    env.summaries.put(summary_row(first, rule_version=2, mean=0.9))
    env.summaries.put(summary_row(second, rule_version=1, mean=None))

    under_one = env.summaries.current([first, second], DERIVATION, "balanced-score", 1)
    under_two = env.summaries.current([first, second], DERIVATION, "balanced-score", 2)

    assert under_one == {
        first: summary_row(first, rule_version=1),
        second: summary_row(second, mean=None),
    }
    assert under_two == {first: summary_row(first, rule_version=2, mean=0.9)}
    assert env.summaries.current([first], DERIVATION + 1, "balanced-score", 1) == {}
    assert env.summaries.current([first], DERIVATION, "other-rule", 1) == {}
    assert env.summaries.current([], DERIVATION, "balanced-score", 1) == {}
