"""The start stock of a slot on the worker's steps (story p1-3, AC1 … AC6): a `seeded` version
at scale 1 runs exactly as before, a `chained-stock` version's slot n > 1 starts from the end
stock its slot n - 1 left (per scheme), a scale above 1 adds bikes capped at capacity, and a
chained slot after a failed slot fails `previous_slot_missing`.

Three slots (08:00, 09:00, 10:00) on the fake city, run by the real `ProcessNextRun` with the
real step executors on the in-memory adapters (`PricingRig`)."""

import dataclasses
import hashlib
import json
from collections.abc import Mapping
from dataclasses import dataclass, field, replace
from datetime import date
from itertools import pairwise
from pathlib import Path
from typing import Any

import pytest

from pricing_demo.domain.day_runs import PREVIOUS_SLOT_MISSING, SOLVER_NO_SOLUTION
from pricing_demo.domain.derived_result import DERIVATION_VERSION
from pricing_demo.domain.failure_codes import failure_reason
from pricing_demo.domain.pricing_versions import (
    DraftDay,
    DraftSlot,
    PricingGoals,
    StockRule,
    new_draft_goals,
)
from pricing_demo.domain.read_model import StationBikesRow
from pricing_demo.domain.runs import Run, RunState, StepName, StepState
from pricing_demo.domain.slot_summary import SLOT_SUMMARY_DERIVATION_VERSION, SlotSummary
from pricing_demo.domain.start_stock import CHAINED_STOCK_RULE, MORE_BIKES_RULE, StartStock
from pricing_demo.domain.traveller_simulation import (
    BalancedScore,
    PriceScheme,
    SimulationInstance,
    SimulationOutputs,
    SimulationRule,
    StationEnd,
)
from tests.support.pricing_runs import INSTANCE_VERSION, SolveCall
from tests.support.results import ResultRig
from tests.support.runs import T0

TIMES = ("0800", "0900", "1000")
DAY = DraftDay(
    date(2025, 3, 10),
    "0800",
    "1000",
    60,
    (DraftSlot("0800", 100, False), DraftSlot("0900", 100, False), DraftSlot("1000", 100, True)),
)
SCHEMES = ("model_prices", "flat")

# Recorded by running this rig on the base commit `bddf301`, before story p1-3 changed any
# source: a seeded version at scale 1 (version A, the default goals, `BalancedScore` v1).
SEEDED_SOLVE_KEYS = {
    "0800": "79a0f7844d504a842d60dd12e0b897bef06c370a686640cbe861aa24b9ed2aa9",
    "0900": "9f7f99578d6d94fb479e896c0e55b386d56f23994a1adfd9e6a72f5dda02dac3",
    "1000": "0d2890ea26f5a50f2c1dbcf633323abcbff3b678cff9c40c7196a691638b4ae0",
}
SEEDED_SIMULATION_KEYS = {
    ("0800", "flat"): "0941e4a24e64ab93ee28c78d3621436a32ff944159c18b5b60db1a9853135fce",
    ("0800", "model_prices"): "3859712280cd33b1b02dc8367194ef70c339ac5af86f778e9ecb734f5f4d95c8",
    ("0900", "flat"): "f0b4bf2f2acf945c0c5e7fed5944e746091b1d3d3e01f27d46f41aac1bfe4814",
    ("0900", "model_prices"): "ab7c8bf08c396abadb9fae4e0c0c6be5c8485b7663c5c2cc1a141bfa40a8dc07",
    ("1000", "flat"): "30eda38587253595773a29eb9a7344607beff4f24d246eeacbc0e9e48dab9f30",
    ("1000", "model_prices"): "c183f043f94448e27b596c7bb26a651f16562bf45428ea75b5822bd109b40cb2",
}
# The digests of what those runs stored, by `digest` below: each slot's solve rows and result
# summary numbers, and each simulation's rows (the same for every slot and both schemes on
# the fake city under `BalancedScore`, where nobody rides a bike).
SEEDED_SOLVE_ROWS = "c26009d32d6bee6c96c2a62b012b9363f940b5e8c2f3bd5a84b3902e06a35278"
SEEDED_RESULT_SUMMARY = "c45c637af97ec43b406879d0ff2aaf83aecd76366d2728090be56fa67761b6d5"
SEEDED_SIMULATION_ROWS = "2145fa38d915ea87f76069ae7022b6600a8a0a92240916e7b4cade93144e86f6"


def _plain(value: object) -> object:
    if dataclasses.is_dataclass(value) and not isinstance(value, type):
        return dataclasses.asdict(value)
    as_dict = getattr(value, "_asdict", None)
    return as_dict() if callable(as_dict) else str(value)


def digest(value: object) -> str:
    return hashlib.sha256(json.dumps(value, sort_keys=True, default=_plain).encode()).hexdigest()


@dataclass
class ShiftRule:
    """`BalancedScore` v1, whose end stock is then lowered by a number of bikes per scheme (1
    under the model's prices, 2 under the flat price, never below 0): on the fake city nobody
    rides under `BalancedScore`, and the chain needs end stocks that differ from the start and
    between the schemes. Records the start stock of every simulation it runs."""

    shifts: Mapping[str, int] = field(default_factory=lambda: {"model_prices": 1, "flat": 2})
    starts: list[tuple[str, dict[str, float]]] = field(default_factory=list)
    rule_id: str = "shift-test"
    rule_version: int = 1

    @property
    def parameters(self) -> Mapping[str, float]:
        return {f"shift_{name}": float(value) for name, value in self.shifts.items()}

    def simulate(self, instance: SimulationInstance, scheme: PriceScheme) -> SimulationOutputs:
        self.starts.append(
            (scheme.kind, {row.station_id: row.inventory_start for row in instance.stations})
        )
        outputs = BalancedScore().simulate(instance, scheme)
        shift = self.shifts[scheme.kind]
        ends = tuple(
            StationEnd(item.station_id, max(0, item.bikes - shift), item.capacity)
            for item in outputs.stations_end
        )
        return replace(
            outputs,
            rule_id=self.rule_id,
            rule_version=self.rule_version,
            parameters=self.parameters,
            stations_end=ends,
            stations_empty=tuple(item.station_id for item in ends if item.bikes < 1),
            stations_full=tuple(item.station_id for item in ends if item.bikes > item.capacity - 1),
        )


class ChainRig(ResultRig):
    def __init__(self, folder: Path, rule: ShiftRule | None = None) -> None:
        super().__init__(folder)
        self.run_ids: dict[str, str] = {}
        self.shift = rule
        current: ShiftRule | BalancedScore = BalancedScore() if rule is None else rule
        self.use_rule(current)
        # The rule the live worker reports: the day and the summaries are read under it.
        self.rig.status.value = replace(
            self.rig.status.value, simulation_rule=SimulationRule.of(current)
        )

    def day_version(
        self, stock_rule: StockRule = "seeded", stock_scale: float = 1, **goals: float
    ) -> str:
        values: PricingGoals = new_draft_goals(None).replacing(goals)
        return self.rig.pricing.create_draft(
            INSTANCE_VERSION,
            None,
            values,
            DAY,
            None,
            T0,
            stock_rule=stock_rule,
            stock_scale=stock_scale,
        ).id

    def seeded_stock(self, version: str, time: str) -> list[StationBikesRow]:
        links = self.rig.artifacts.links_of_slot(f"{version}.{time}")
        return self.rig.read_model.station_bikes(links[StepName.TRAVELLERS_AND_BIKES])

    def simulation_key(self, version: str, time: str, scheme: str) -> str:
        return next(
            item.simulation_key
            for item in self.rig.simulations.links_of(version)
            if item.slot_id == f"{version}.{time}" and item.price_scheme == scheme
        )

    def end_stock(self, version: str, time: str, scheme: str) -> dict[str, float]:
        stored = self.rig.simulations.stored_of(self.simulation_key(version, time, scheme))
        assert stored is not None
        return {row.station_id: row.bikes_end for row in stored.rows.stations}

    def solve_key(self, version: str, time: str) -> str:
        key = self.rig.solves.solve_key_of(version, f"{version}.{time}")
        assert key is not None
        return key

    def solve_inputs(self, version: str, time: str) -> Mapping[str, Any]:
        artifact = self.rig.artifacts.get(self.solve_key(version, time))
        assert artifact is not None
        return artifact.inputs

    def summary(self, version: str, time: str) -> SlotSummary:
        rule = self.rig.status.value.simulation_rule
        assert rule is not None
        found = self.rig.slot_summaries.current(
            [f"{version}.{time}"], SLOT_SUMMARY_DERIVATION_VERSION, rule.id, rule.version
        )
        return found[f"{version}.{time}"]

    def requests_of(self, version: str) -> dict[str | None, SolveCall]:
        """The solve requests of the version's day run, by slot time, each with the stock the
        working `Instance_1.json` held when the solver read it."""
        return {
            item.request.slot: item
            for item in self.solver.calls
            if item.request.run_id == self.run_ids[version]
        }

    def run_day(self, version: str) -> Run:
        run = self.run(version)
        self.run_ids[version] = run.id
        return run


@pytest.fixture
def rig(tmp_path: Path) -> ChainRig:
    return ChainRig(tmp_path)


@pytest.fixture
def shift_rig(tmp_path: Path) -> ChainRig:
    return ChainRig(tmp_path, ShiftRule())


def bikes(rows: list[StationBikesRow]) -> dict[str, float]:
    return {row.station_id: row.inventory_start for row in rows}


def test_seeded_unchanged(rig: ChainRig) -> None:
    version = rig.day_version()
    assert rig.run_day(version).state is RunState.SUCCEEDED

    assert {time: rig.solve_key(version, time) for time in TIMES} == SEEDED_SOLVE_KEYS
    assert {
        (time, scheme): rig.simulation_key(version, time, scheme)
        for time in TIMES
        for scheme in SCHEMES
    } == SEEDED_SIMULATION_KEYS
    for time in TIMES:
        key = rig.solve_key(version, time)
        assert "start_stock" not in rig.solve_inputs(version, time)
        assert digest([dataclasses.asdict(row) for row in rig.rig.solves.rows(key)]) == (
            SEEDED_SOLVE_ROWS
        )
        summary = rig.rig.solves.summary_of(key, DERIVATION_VERSION)
        assert summary is not None
        assert digest(summary.numbers) == SEEDED_RESULT_SUMMARY
        for scheme in SCHEMES:
            stored = rig.rig.simulations.stored_of(rig.simulation_key(version, time, scheme))
            assert stored is not None
            assert digest(stored.rows) == SEEDED_SIMULATION_ROWS
    # No start stock reaches the solver: the working instance is the one step 4 built.
    requests = rig.requests_of(version)
    assert set(requests) == set(TIMES)
    for time in TIMES:
        assert requests[time].request.station_inventory is None
        assert requests[time].station_inventory == bikes(rig.seeded_stock(version, time))
        added = rig.summary(version, time).numbers
        assert (added["bikes_added"].value, added["bikes_not_fitted"].value) == (0, 0)


def test_chain_reads_previous_end_stock(shift_rig: ChainRig) -> None:
    rig = shift_rig
    version = rig.day_version("chained-stock")
    assert rig.run_day(version).state is RunState.SUCCEEDED
    requests = rig.requests_of(version)
    starts = rig.shift.starts if rig.shift is not None else []
    assert len(starts) == 6  # three slots, two schemes, nothing shared

    seeded = bikes(rig.seeded_stock(version, "0800"))
    # Slot 1 starts from the seeded draw (scale 1), under the chained rule.
    assert requests["0800"].request.station_inventory == seeded
    assert requests["0800"].station_inventory == seeded
    assert starts[0] == ("model_prices", seeded)
    assert starts[1] == ("flat", seeded)
    for index, (previous, time) in enumerate(pairwise(TIMES), start=1):
        model_end = rig.end_stock(version, previous, "model_prices")
        flat_end = rig.end_stock(version, previous, "flat")
        assert model_end != flat_end
        # The solve reads the previous slot's `model_prices` end stock, in the instance file.
        assert requests[time].request.station_inventory == model_end
        assert requests[time].station_inventory == model_end
        # Each simulation starts from its own scheme's previous end stock.
        assert starts[2 * index] == ("model_prices", model_end)
        assert starts[2 * index + 1] == ("flat", flat_end)
    # The fixed solver inputs are those of every solve: `inventory_level` stays None.
    for time in TIMES:
        assert requests[time].request.fixed_inputs["inventory_level"] is None


def test_keys_include_start_stock(shift_rig: ChainRig) -> None:
    rig = shift_rig
    seeded = rig.day_version()
    chained = rig.day_version("chained-stock")
    rig.run_day(seeded)
    rig.run_day(chained)

    for time in TIMES:
        assert rig.solve_key(chained, time) != rig.solve_key(seeded, time)
        for scheme in SCHEMES:
            assert rig.simulation_key(chained, time, scheme) != rig.simulation_key(
                seeded, time, scheme
            )
        inputs = rig.solve_inputs(chained, time)
        request = rig.requests_of(chained)[time].request
        assert request.station_inventory is not None
        expected = StartStock(request.station_inventory, (CHAINED_STOCK_RULE,), None, None)
        assert inputs["start_stock"] == {"rules": ["chained-stock v1"], "sha256": expected.sha256}
        assert "start_stock" not in rig.solve_inputs(seeded, time)


def test_flat_chain_reused_across_versions(shift_rig: ChainRig) -> None:
    rig = shift_rig
    first = rig.day_version("chained-stock")
    second = rig.day_version("chained-stock", ridership_weight=9.0)
    rig.run_day(first)
    run = rig.run_day(second)

    for time in TIMES:
        assert rig.simulation_key(first, time, "flat") == rig.simulation_key(second, time, "flat")
        assert rig.simulation_key(first, time, "model_prices") != rig.simulation_key(
            second, time, "model_prices"
        )
    # The second version simulated only its model prices: each flat simulation is stored once.
    simulated = [item for item in run.steps if item.step is StepName.TRAVELLER_SIMULATION]
    assert [item.counts.get("reused") for item in simulated] == [["flat"]] * 3
    starts = rig.shift.starts if rig.shift is not None else []
    assert [kind for kind, _ in starts].count("flat") == 3


def test_more_bikes_capped(rig: ChainRig) -> None:
    version = rig.day_version(stock_scale=1.5)
    rig.run_day(version)
    requests = rig.requests_of(version)

    seeded = rig.seeded_stock(version, "0800")
    # The fake city's seeded draw (capacity 20 everywhere), as step 4 stores it.
    assert bikes(seeded) == {
        "bss_fake_H1_0": 0,
        "bss_fake_H1_1": 0,
        "bss_fake_H2_0": 20,
        "bss_fake_H2_1": 20,
        "bss_fake_H3_0": 15,
        "bss_fake_H3_1": 14,
        "bss_fake_H4_0": 18,
        "bss_fake_H4_1": 2,
        "bss_fake_H5_0": 8,
        "bss_fake_H5_1": 1,
        "bss_fake_H6_0": 4,
        "bss_fake_H6_1": 10,
    }
    expected = {
        "bss_fake_H1_0": 0,
        "bss_fake_H1_1": 0,
        "bss_fake_H2_0": 20,  # 30 does not fit: 10 left out
        "bss_fake_H2_1": 20,  # 10 left out
        "bss_fake_H3_0": 20,  # 22.5 → 23, capped: 5 added, 3 left out
        "bss_fake_H3_1": 20,  # 21: 6 added, 1 left out
        "bss_fake_H4_0": 20,  # 27: 2 added, 7 left out
        "bss_fake_H4_1": 3,
        "bss_fake_H5_0": 12,
        "bss_fake_H5_1": 2,  # 1.5 → 2, half up
        "bss_fake_H6_0": 6,
        "bss_fake_H6_1": 15,
    }
    # Every slot of a seeded version starts from its own seeded draw x scale.
    for time in TIMES:
        assert requests[time].request.station_inventory == expected
        assert requests[time].station_inventory == expected
        assert rig.solve_inputs(version, time)["start_stock"]["rules"] == [MORE_BIKES_RULE]
        numbers = rig.summary(version, time).numbers
        assert numbers["bikes_added"].value == 5 + 6 + 2 + 1 + 4 + 1 + 2 + 5
        assert numbers["bikes_not_fitted"].value == 10 + 10 + 3 + 1 + 7
        assert (numbers["bikes_added"].unit, numbers["bikes_added"].source) == (
            "bikes",
            "derived",
        )
        # The capacities stay as step 4 stored them.
        assert {row.capacity for row in rig.seeded_stock(version, time)} == {20}


def test_summary_counts_actual_start(shift_rig: ChainRig) -> None:
    rig = shift_rig
    version = rig.day_version("chained-stock")
    rig.run_day(version)

    first, second = rig.summary(version, "0800"), rig.summary(version, "0900")
    # 08:00 starts seeded: two stations without a bike, two full.
    assert first.numbers["stations_empty_start"].value == 2
    assert first.numbers["stations_full_start"].value == 2
    # Its model end stock emptied `bss_fake_H5_1` (1 bike, lowered by 1) and left no station
    # full: 09:00 counts its actual start.
    assert rig.end_stock(version, "0800", "model_prices")["bss_fake_H5_1"] == 0
    assert second.numbers["stations_empty_start"].value == 3
    assert second.numbers["stations_full_start"].value == 0


def test_failed_slot_breaks_chain(shift_rig: ChainRig) -> None:
    rig = shift_rig
    version = rig.day_version("chained-stock")
    rig.settings.set_pricing_model(
        {"fail_at": {"step": "pricing_model", "code": SOLVER_NO_SOLUTION, "slot": "0900"}}
    )

    run = rig.run_day(version)

    failed = [
        item
        for item in run.steps
        if item.slot == f"{version}.1000" and item.state is StepState.FAILED
    ]
    assert [(item.step, item.failure_code, item.reason) for item in failed] == [
        (
            StepName.PRICING_MODEL,
            PREVIOUS_SLOT_MISSING,
            failure_reason(PREVIOUS_SLOT_MISSING),
        )
    ]
    # No solve was asked for 10:00, and nothing of it is stored.
    assert set(rig.requests_of(version)) == {"0800", "0900"}
    assert rig.rig.solves.solve_key_of(version, f"{version}.1000") is None
    assert not [
        item for item in rig.rig.simulations.links_of(version) if item.slot_id.endswith(".1000")
    ]
    rule = rig.rig.status.value.simulation_rule
    assert rule is not None
    assert set(
        rig.rig.slot_summaries.current(
            [f"{version}.{time}" for time in TIMES],
            SLOT_SUMMARY_DERIVATION_VERSION,
            rule.id,
            rule.version,
        )
    ) == {f"{version}.0800"}
    # The day: 09:00 and 10:00 failed with their own slot codes, and only 08:00 is summed.
    day = rig.day.execute(version)
    codes = {
        item.slot.time: None if item.failure is None else item.failure.code for item in day.slots
    }
    assert codes == {"0800": None, "0900": SOLVER_NO_SOLUTION, "1000": PREVIOUS_SLOT_MISSING}
    assert day.figures is not None
    assert day.figures.runs == 1
