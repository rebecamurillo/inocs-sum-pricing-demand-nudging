"""Play sets: the committed files load into frozen domain values, list their days, and a
malformed set is refused with the field and the value it breaks on (CAP-2)."""

import copy
from collections.abc import Callable
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any

import pytest
import yaml

from pricing_demo.domain.play_data import NoTuesdayOffered, first_tuesday
from pricing_demo.domain.play_sets import (
    PlaySet,
    PlaySetNotFound,
    PlaySetRefused,
    days_of,
    play_set_from_mapping,
)
from pricing_demo.domain.pricing_versions import GOAL_NAMES
from pricing_demo.infrastructure.play_sets.yaml_files import YamlPlaySets

SETS = Path(__file__).resolve().parents[4] / "play" / "sets"
FIXED_GOALS = {
    "cost_bike_chf": 0.6,
    "pt_fare_chf": 2.0,
    "car_parking_fee_chf": 2.8,
    "flat_price_per_ride_chf": 2.0,
}
MODEL_DEFAULT_GOALS = {
    "ridership_weight": 8,
    "lowest_price_chf": 0.6,
    "station_balance_weight": 0.5,
    "max_displayed_options": 10,
}

Document = dict[str, Any]


def load(set_id: str) -> PlaySet:
    return YamlPlaySets(SETS).load(set_id)


def fixture_document() -> Document:
    document = yaml.safe_load((SETS / "fixture.yaml").read_text(encoding="utf-8"))
    assert isinstance(document, dict)
    return document


def changed(change: Callable[[Document], object]) -> Document:
    document = copy.deepcopy(fixture_document())
    change(document)
    return document


def refusal(document: Document, set_id: str = "fixture") -> PlaySetRefused:
    with pytest.raises(PlaySetRefused) as caught:
        play_set_from_mapping(document, set_id)
    return caught.value


def add_d5(*options: tuple[str, object]) -> Callable[[Document], object]:
    def change(document: Document) -> None:
        document["board"]["decisions"].append(
            {
                "id": "d5",
                "label_key": "board.d5",
                "stock_scale": True,
                "optional": True,
                "options": [{"id": option, "value": value} for option, value in options],
            }
        )

    return change


def add_extra_day(**fields: object) -> Callable[[Document], object]:
    def change(document: Document) -> None:
        document["extra_days"].append(
            {"id": "city", "kind": "city_card", "label_key": "extra.city", "goals": {}, **fields}
        )

    return change


def set_value(path: str, value: object) -> Callable[[Document], object]:
    """Sets `value` at a path of keys and list indexes separated by `/`."""

    def change(document: Document) -> None:
        *parents, last = path.split("/")
        target: Any = document
        for part in parents:
            target = target[int(part)] if isinstance(target, list) else target[part]
        if isinstance(target, list):
            target[int(last)] = value
        else:
            target[last] = value

    return change


def delete(path: str) -> Callable[[Document], object]:
    def change(document: Document) -> None:
        *parents, last = path.split("/")
        target: Any = document
        for part in parents:
            target = target[int(part)] if isinstance(target, list) else target[part]
        del target[last]

    return change


def test_working_day_values() -> None:
    play_set = load("working-day")

    assert play_set.id == "working-day"
    assert play_set.scenario == 1
    assert play_set.data == "computed"
    assert play_set.instance.dataset == "latest"
    assert dict(play_set.instance.parameters) == {
        "radius_m": 1000,
        "min_od_distance_m": 501,
        "seed": 42,
    }
    day = play_set.day
    assert (day.from_, day.to, day.every, day.date) == ("0600", "1800", 60, "first-tuesday")
    assert dict(day.levels) == {
        "0600": 50,
        "0700": 110,
        "0800": 140,
        "0900": 120,
        "1000": 80,
        "1100": 60,
        "1200": 80,
        "1300": 70,
        "1400": 70,
        "1500": 80,
        "1600": 110,
        "1700": 130,
        "1800": 90,
    }
    assert dict(play_set.fixed_goals) == FIXED_GOALS
    assert play_set.stock_rule == "chained-stock"
    board = {
        decision.id: (
            decision.goal,
            decision.stock_scale,
            [(option.id, option.value) for option in decision.options],
            decision.optional,
        )
        for decision in play_set.board.decisions
    }
    assert board == {
        "d1": ("ridership_weight", False, [("0", 0), ("0p5", 0.5), ("8", 8)], False),
        "d2": ("lowest_price_chf", False, [("0", 0), ("0p5", 0.5), ("1", 1.0)], False),
        "d3": ("station_balance_weight", False, [("no", 0), ("yes", 0.5)], False),
        "d4": ("max_displayed_options", False, [("1", 1), ("3", 3), ("10", 10)], False),
        "d5": (None, True, [("today", 1)], True),
    }
    assert [decision.label_key for decision in play_set.board.decisions] == [
        f"board.d{number}" for number in range(1, 6)
    ]
    assert len(play_set.board.cells) == 54
    model_default, city_parking = play_set.extra_days
    assert (model_default.id, model_default.kind, model_default.label_key) == (
        "model-default",
        "model_default",
        "extra.model_default",
    )
    assert model_default.reference is True
    assert model_default.based_on is None
    assert dict(model_default.goals) == MODEL_DEFAULT_GOALS
    assert (city_parking.id, city_parking.kind, city_parking.label_key) == (
        "city-parking-5",
        "city_card",
        "extra.city_parking_5",
    )
    assert city_parking.based_on == "model-default"
    assert city_parking.reference is False
    assert dict(city_parking.goals) == {"car_parking_fee_chf": 5}
    first_line = (SETS / "working-day.yaml").read_text(encoding="utf-8").splitlines()[0]
    assert first_line.startswith("#")
    assert "G-3" in first_line
    assert "§ 12" in first_line


def test_sample_matches_working_day_board() -> None:
    sample, working_day = load("sample"), load("working-day")

    assert sample.id == "sample"
    assert sample.data == "sample"
    assert sample.instance.dataset == "latest"
    assert sample.board == working_day.board
    assert sample.day == working_day.day
    assert sample.fixed_goals == working_day.fixed_goals
    assert sample.stock_rule == working_day.stock_rule
    assert sample.extra_days == working_day.extra_days
    assert sample.instance.name != working_day.instance.name


def test_fixture_is_small() -> None:
    fixture = load("fixture")

    assert fixture.data == "sample"
    assert (fixture.day.from_, fixture.day.to, fixture.day.every) == ("0800", "0900", 60)
    assert list(fixture.day.levels) == ["0800", "0900"]
    days = days_of(fixture)
    assert [day.id for day in days] == [
        "d1-0_d2-0p5_d3-yes_d4-3",
        "d1-8_d2-0p5_d3-yes_d4-3",
        "model-default",
    ]
    assert [day.goals["ridership_weight"] for day in days[:2]] == [0, 8]
    assert {day.goals["lowest_price_chf"] for day in days[:2]} == {0.5}
    (extra,) = fixture.extra_days
    assert (extra.kind, extra.label_key, extra.reference) == (
        "model_default",
        "extra.model_default",
        True,
    )


@pytest.mark.parametrize(
    ("change", "field", "value"),
    [
        pytest.param(
            set_value("fixed_goals/cost_of_bike", 1), "fixed_goals", "cost_of_bike", id="goal"
        ),
        pytest.param(set_value("board/cells/1/d2", "1"), "board.cells[1].d2", "1", id="cell"),
        pytest.param(set_value("day/every", 45), "day.every", 45, id="every"),
        pytest.param(
            add_extra_day(based_on="nothing"),
            "extra_days[1].based_on",
            "nothing",
            id="based-on",
        ),
        pytest.param(set_value("set", "other"), "set", "other", id="set"),
        pytest.param(
            add_d5(("today", 1), ("double", 2.5)),
            "board.decisions[4].options[1].value",
            2.5,
            id="d5-above-2",
        ),
        pytest.param(delete("extra_days/0/kind"), "extra_days[0].kind", None, id="no-kind"),
        pytest.param(
            delete("extra_days/0/label_key"), "extra_days[0].label_key", None, id="no-label-key"
        ),
        pytest.param(delete("extra_days/0/reference"), "extra_days", [], id="no-reference"),
        pytest.param(
            add_extra_day(id="second", reference=True),
            "extra_days",
            ["model-default", "second"],
            id="several-references",
        ),
    ],
)
def test_refusals(change: Callable[[Document], object], field: str, value: object) -> None:
    error = refusal(changed(change))

    assert (error.set_id, error.field, error.value) == ("fixture", field, value)
    assert str(error).startswith(f"Play set fixture: {field} = {value!r} is refused: ")


@pytest.mark.parametrize(
    ("change", "field", "value"),
    [
        pytest.param(
            add_d5(("half", 0.5)),
            "board.decisions[4].options[0].value",
            0.5,
            id="stock-scale-below-1",
        ),
        pytest.param(set_value("day/from", "0900"), "day.to", "0900", id="from-not-before-to"),
        pytest.param(set_value("day/every", 120), "day.to", "0900", id="span-not-divisible"),
        pytest.param(set_value("day/every", 30), "day.levels.0830", None, id="step-no-level"),
    ],
)
def test_refusals_grid_and_scale(
    change: Callable[[Document], object], field: str, value: object
) -> None:
    error = refusal(changed(change))

    assert (error.field, error.value) == (field, value)


def test_days_of_working_day() -> None:
    play_set = load("working-day")

    days = days_of(play_set)

    assert len(days) == 56
    assert len({day.id for day in days}) == 56
    assert days[0].id == "d1-0_d2-0_d3-no_d4-1"
    assert days[53].id == "d1-8_d2-1_d3-yes_d4-10"
    assert [day.id for day in days[54:]] == ["model-default", "city-parking-5"]
    for day in days:
        assert list(day.goals)[: len(FIXED_GOALS)] == list(FIXED_GOALS)
        assert set(day.goals) == set(GOAL_NAMES)
        assert day.stock_scale == 1
        assert day.stock_rule == "chained-stock"
    cell = days[0]
    assert cell.kind == "cell"
    assert cell.label_key is None
    assert cell.reference is False
    assert dict(cell.options) == {"d1": "0", "d2": "0", "d3": "no", "d4": "1"}
    assert {name: cell.goals[name] for name in MODEL_DEFAULT_GOALS} == {
        "ridership_weight": 0,
        "lowest_price_chf": 0,
        "station_balance_weight": 0,
        "max_displayed_options": 1,
    }
    model_default, city_parking = days[54:]
    assert dict(model_default.goals) == {**FIXED_GOALS, **MODEL_DEFAULT_GOALS}
    assert dict(model_default.options) == {}
    assert dict(city_parking.goals) == {
        **FIXED_GOALS,
        **MODEL_DEFAULT_GOALS,
        "car_parking_fee_chf": 5,
    }


def test_day_id_d5_segment() -> None:
    assert not any("_d5-" in day.id for day in days_of(load("working-day")))

    play_set = play_set_from_mapping(changed(add_d5(("today", 1), ("more", 1.5))), "fixture")
    days = days_of(play_set)

    assert [day.id for day in days] == [
        "d1-0_d2-0p5_d3-yes_d4-3",
        "d1-8_d2-0p5_d3-yes_d4-3",
        "model-default",
    ]
    assert [day.stock_scale for day in days] == [1, 1, 1]

    document = changed(add_d5(("today", 1), ("more", 1.5)))
    document["board"]["cells"] = "all"
    days = days_of(play_set_from_mapping(document, "fixture"))

    assert [day.id for day in days[:4]] == [
        "d1-0_d2-0p5_d3-yes_d4-3_d5-today",
        "d1-0_d2-0p5_d3-yes_d4-3_d5-more",
        "d1-8_d2-0p5_d3-yes_d4-3_d5-today",
        "d1-8_d2-0p5_d3-yes_d4-3_d5-more",
    ]
    assert [day.stock_scale for day in days[:4]] == [1, 1.5, 1, 1.5]


def test_cell_names_every_decision() -> None:
    error = refusal(changed(delete("board/cells/0/d3")))

    assert (error.field, error.value) == ("board.cells[0].d3", None)
    for cell in load("fixture").board.cells:
        assert {"d3", "d4"} <= set(cell)


def test_extra_day_kind_and_reference() -> None:
    for set_id in ("working-day", "sample", "fixture"):
        play_set = load(set_id)

        assert play_set.reference_day_id == "model-default"
        for extra in play_set.extra_days:
            assert extra.kind in ("model_default", "city_card")
            assert extra.label_key.startswith("extra.")
            assert extra.reference is (extra.id == "model-default")
        extra_days = [day for day in days_of(play_set) if day.kind != "cell"]
        assert [(day.id, day.kind, day.label_key, day.reference) for day in extra_days] == [
            (extra.id, extra.kind, extra.label_key, extra.reference)
            for extra in play_set.extra_days
        ]


def test_a_cell_names_an_optional_decision_or_leaves_it_out() -> None:
    document = changed(add_d5(("today", 1), ("more", 1.5)))
    document["board"]["cells"][1]["d5"] = "more"

    days = days_of(play_set_from_mapping(document, "fixture"))

    assert [day.id for day in days[:2]] == [
        "d1-0_d2-0p5_d3-yes_d4-3",
        "d1-8_d2-0p5_d3-yes_d4-3_d5-more",
    ]
    assert [day.stock_scale for day in days[:2]] == [1, 1.5]


def test_a_date_is_normalised_to_iso() -> None:
    document = changed(set_value("day/date", date(2025, 3, 4)))

    assert play_set_from_mapping(document, "fixture").day.date == "2025-03-04"
    document = changed(set_value("day/date", "2025-03-04"))
    assert play_set_from_mapping(document, "fixture").day.date == "2025-03-04"


def test_a_based_on_chain_merges_from_the_root_down() -> None:
    document = changed(add_extra_day(id="parking", based_on="model-default"))
    document["extra_days"][1]["goals"] = {"car_parking_fee_chf": 5, "ridership_weight": 4}
    document["extra_days"].append(
        {
            "id": "fare",
            "kind": "city_card",
            "label_key": "extra.fare",
            "based_on": "parking",
            "goals": {"pt_fare_chf": 3},
        }
    )

    days = days_of(play_set_from_mapping(document, "fixture"))

    assert dict(days[-1].goals) == {
        **FIXED_GOALS,
        **MODEL_DEFAULT_GOALS,
        "car_parking_fee_chf": 5,
        "ridership_weight": 4,
        "pt_fare_chf": 3,
    }


def two_decisions_with_the_goal(document: Document) -> None:
    document["board"]["decisions"][1]["goal"] = "ridership_weight"


def a_based_on_cycle(document: Document) -> None:
    document["extra_days"][0]["based_on"] = "city"
    add_extra_day(based_on="model-default")(document)


def two_stock_scale_decisions(document: Document) -> None:
    add_d5(("today", 1))(document)
    add_d5(("more", 1.5))(document)
    document["board"]["decisions"][5]["id"] = "d6"


def an_extra_day_named_like_a_cell(document: Document) -> None:
    document["board"]["decisions"] = document["board"]["decisions"][:1]
    document["board"]["cells"] = "all"
    document["extra_days"][0]["id"] = "d1-8"


def a_null_optional_option(document: Document) -> None:
    add_d5(("today", 1), ("more", 1.5))(document)
    document["board"]["cells"][0]["d5"] = None


def no_decision_in_the_day_id(document: Document) -> None:
    document["board"]["decisions"] = document["board"]["decisions"][1:2]
    document["board"]["decisions"][0]["optional"] = True
    document["board"]["cells"] = [{"d2": "0p5"}]


def all_without_a_decision_in_the_day_id(document: Document) -> None:
    no_decision_in_the_day_id(document)
    document["board"]["cells"] = "all"


def octal_level_key(document: Document) -> None:
    document["day"]["levels"] = {384: 140, "0900": 120}


@pytest.mark.parametrize(
    ("change", "field", "value"),
    [
        pytest.param(set_value("extra", 1), "(document)", "extra", id="unknown-key"),
        pytest.param(delete("stock_rule"), "stock_rule", None, id="missing-key"),
        pytest.param(set_value("scenario", 3), "scenario", 3, id="scenario"),
        pytest.param(set_value("scenario", 1.0), "scenario", 1.0, id="scenario-float"),
        pytest.param(set_value("scenario", True), "scenario", True, id="scenario-bool"),
        pytest.param(set_value("data", "live"), "data", "live", id="data"),
        pytest.param(set_value("instance", []), "instance", [], id="instance-not-a-map"),
        pytest.param(set_value("instance/radius", 3), "instance", "radius", id="instance-key"),
        pytest.param(delete("instance/name"), "instance.name", None, id="instance-name"),
        pytest.param(set_value("instance/dataset", ""), "instance.dataset", "", id="dataset"),
        pytest.param(set_value("instance/seed", "42"), "instance.seed", "42", id="param-type"),
        pytest.param(set_value("day/foo", 1), "day", "foo", id="day-key"),
        pytest.param(set_value("day/from", 480), "day.from", 480, id="octal-from"),
        pytest.param(set_value("day/to", "2460"), "day.to", "2460", id="bad-to"),
        pytest.param(set_value("day/every", True), "day.every", True, id="every-bool"),
        pytest.param(octal_level_key, "day.levels", 384, id="octal-level-key"),
        pytest.param(set_value("day/levels", []), "day.levels", [], id="levels-not-a-map"),
        pytest.param(set_value("day/levels/0800", 145), "day.levels.0800", 145, id="level-step"),
        pytest.param(set_value("day/levels/0800", 310), "day.levels.0800", 310, id="level-max"),
        pytest.param(set_value("day/levels/0800", 1.5), "day.levels.0800", 1.5, id="level-type"),
        pytest.param(set_value("day/levels/1000", 100), "day.levels", "1000", id="off-grid"),
        pytest.param(set_value("day/date", "tuesday"), "day.date", "tuesday", id="date"),
        pytest.param(set_value("day/date", "2025-02-30"), "day.date", "2025-02-30", id="day"),
        pytest.param(set_value("day/date", 5), "day.date", 5, id="date-type"),
        pytest.param(
            set_value("day/date", datetime(2025, 3, 4, 10, 0)),
            "day.date",
            datetime(2025, 3, 4, 10, 0),
            id="date-with-a-time",
        ),
        pytest.param(
            set_value("fixed_goals/pt_fare_chf", "2"),
            "fixed_goals.pt_fare_chf",
            "2",
            id="goal-value",
        ),
        pytest.param(
            set_value("fixed_goals/pt_fare_chf", False),
            "fixed_goals.pt_fare_chf",
            False,
            id="goal-bool",
        ),
        pytest.param(set_value("fixed_goals", [1]), "fixed_goals", [1], id="goals-not-a-map"),
        pytest.param(set_value("stock_rule", "fresh"), "stock_rule", "fresh", id="stock-rule"),
        pytest.param(set_value("board/x", 1), "board", "x", id="board-key"),
        pytest.param(set_value("board/decisions", []), "board.decisions", [], id="no-decisions"),
        pytest.param(
            set_value("board/decisions/0/goal", "speed"),
            "board.decisions[0].goal",
            "speed",
            id="decision-goal",
        ),
        pytest.param(
            set_value("board/decisions/0/stock_scale", True),
            "board.decisions[0]",
            "d1",
            id="goal-and-stock-scale",
        ),
        pytest.param(
            delete("board/decisions/0/goal"), "board.decisions[0]", "d1", id="no-goal-nor-scale"
        ),
        pytest.param(
            two_decisions_with_the_goal,
            "board.decisions[1].goal",
            "ridership_weight",
            id="goal-twice",
        ),
        pytest.param(
            set_value("board/decisions/1/id", "d1"),
            "board.decisions[1].id",
            "d1",
            id="decision-id-twice",
        ),
        pytest.param(
            set_value("board/decisions/1/id", "d_2"),
            "board.decisions[1].id",
            "d_2",
            id="decision-id-format",
        ),
        pytest.param(
            set_value("board/decisions/0/label_key", 3),
            "board.decisions[0].label_key",
            3,
            id="label-key-type",
        ),
        pytest.param(
            set_value("board/decisions/0/optional", "no"),
            "board.decisions[0].optional",
            "no",
            id="optional-type",
        ),
        pytest.param(
            set_value("board/decisions/0/options", []),
            "board.decisions[0].options",
            [],
            id="no-options",
        ),
        pytest.param(
            set_value("board/decisions/0/options/1/id", "0"),
            "board.decisions[0].options[1].id",
            "0",
            id="option-id-twice",
        ),
        pytest.param(
            set_value("board/decisions/0/options/1/id", 8),
            "board.decisions[0].options[1].id",
            8,
            id="option-id-int",
        ),
        pytest.param(
            set_value("board/decisions/0/options/1/id", "0-5"),
            "board.decisions[0].options[1].id",
            "0-5",
            id="option-id-format",
        ),
        pytest.param(
            set_value("board/decisions/0/options/1/value", "8"),
            "board.decisions[0].options[1].value",
            "8",
            id="option-value",
        ),
        pytest.param(
            set_value("board/decisions/0/options/1/label", "eight"),
            "board.decisions[0].options[1]",
            "label",
            id="option-key",
        ),
        pytest.param(
            add_d5(("today", 1), ("today", 1.5)),
            "board.decisions[4].options[1].id",
            "today",
            id="d5-option-twice",
        ),
        pytest.param(
            two_stock_scale_decisions,
            "board.decisions[5].stock_scale",
            True,
            id="two-stock-scales",
        ),
        pytest.param(set_value("board/cells", "some"), "board.cells", "some", id="cells"),
        pytest.param(set_value("board/cells", []), "board.cells", [], id="no-cells"),
        pytest.param(set_value("board/cells/0", "d1"), "board.cells[0]", "d1", id="cell-type"),
        pytest.param(
            set_value("board/cells/0/d9", "1"), "board.cells[0]", "d9", id="cell-decision"
        ),
        pytest.param(
            set_value("board/cells/1/d1", "0"),
            "board.cells[1]",
            "d1-0_d2-0p5_d3-yes_d4-3",
            id="cell-twice",
        ),
        pytest.param(a_null_optional_option, "board.cells[0].d5", None, id="cell-null-option"),
        pytest.param(
            no_decision_in_the_day_id,
            "board.cells[0]",
            {"d2": "0p5"},
            id="cell-without-an-id",
        ),
        pytest.param(
            all_without_a_decision_in_the_day_id, "board.cells", "all", id="all-without-an-id"
        ),
        pytest.param(set_value("extra_days", {}), "extra_days", {}, id="extra-days-type"),
        pytest.param(set_value("extra_days/0", "x"), "extra_days[0]", "x", id="extra-day-type"),
        pytest.param(delete("extra_days/0/id"), "extra_days[0].id", None, id="extra-no-id"),
        pytest.param(
            set_value("extra_days/0/id", "Model"), "extra_days[0].id", "Model", id="extra-id"
        ),
        pytest.param(
            set_value("extra_days/0/id", "d1-0_d2-0p5_d3-yes_d4-3"),
            "extra_days[0].id",
            "d1-0_d2-0p5_d3-yes_d4-3",
            id="extra-id-format",
        ),
        pytest.param(
            set_value("extra_days/0/kind", "other"),
            "extra_days[0].kind",
            "other",
            id="extra-kind",
        ),
        pytest.param(delete("extra_days/0/goals"), "extra_days[0].goals", None, id="no-goals"),
        pytest.param(
            set_value("extra_days/0/note", 1), "extra_days[0]", "note", id="extra-day-key"
        ),
        pytest.param(
            set_value("extra_days/0/reference", "yes"),
            "extra_days[0].reference",
            "yes",
            id="reference-type",
        ),
        pytest.param(
            set_value("extra_days/0/goals/speed", 1),
            "extra_days[0].goals",
            "speed",
            id="extra-goal",
        ),
        pytest.param(
            add_extra_day(id="model-default"),
            "extra_days[1].id",
            "model-default",
            id="extra-id-twice",
        ),
        pytest.param(
            set_value("extra_days/0/based_on", "model-default"),
            "extra_days[0].based_on",
            "model-default",
            id="based-on-itself",
        ),
        pytest.param(
            an_extra_day_named_like_a_cell, "extra_days[0].id", "d1-8", id="extra-id-of-a-cell"
        ),
        pytest.param(a_based_on_cycle, "extra_days[0].based_on", "city", id="based-on-cycle"),
    ],
)
def test_other_refusals(change: Callable[[Document], object], field: str, value: object) -> None:
    error = refusal(changed(change))

    assert (error.field, error.value) == (field, value)


def test_the_yaml_source_refuses_an_unsafe_or_unknown_id(tmp_path: Path) -> None:
    for set_id in ("../fixture", "Fixture", "", "missing"):
        with pytest.raises(PlaySetNotFound) as caught:
            YamlPlaySets(SETS).load(set_id)
        assert caught.value.set_id == set_id


def test_the_yaml_source_refuses_a_document_that_is_not_a_map(tmp_path: Path) -> None:
    (tmp_path / "listed.yaml").write_text("- 1\n- 2\n", encoding="utf-8")

    with pytest.raises(PlaySetRefused) as caught:
        YamlPlaySets(tmp_path).load("listed")

    assert (caught.value.field, caught.value.value) == ("(document)", [1, 2])


def test_the_yaml_source_refuses_a_key_written_twice(tmp_path: Path) -> None:
    text = (SETS / "fixture.yaml").read_text(encoding="utf-8")
    (tmp_path / "twice.yaml").write_text(
        text.replace("set: fixture", "set: twice").replace(
            '    "0900": 120\n', '    "0900": 120\n    "0800": 60\n'
        ),
        encoding="utf-8",
    )

    with pytest.raises(PlaySetRefused) as caught:
        YamlPlaySets(tmp_path).load("twice")

    assert (caught.value.field, caught.value.value) == ("(document)", "0800")


@pytest.mark.parametrize(
    "content", [b"set: [broken\n", b"set: \xff\n"], ids=["not-yaml", "not-utf-8"]
)
def test_the_yaml_source_refuses_a_file_it_cannot_read(tmp_path: Path, content: bytes) -> None:
    (tmp_path / "broken.yaml").write_bytes(content)

    with pytest.raises(PlaySetRefused) as caught:
        YamlPlaySets(tmp_path).load("broken")

    assert (caught.value.field, caught.value.value) == ("(document)", None)


def test_first_tuesday_resolution() -> None:
    # 2025-03-06 is a Thursday: the first Tuesday offered is 2025-03-11, whatever today is.
    offered = [date(2025, 3, 6) + timedelta(days=offset) for offset in range(10)]

    assert first_tuesday(offered) == date(2025, 3, 11)
    assert first_tuesday(list(reversed(offered))) == date(2025, 3, 11)
    assert first_tuesday([date(2025, 3, 18), date(2025, 3, 11)]) == date(2025, 3, 11)

    without = [date(2025, 3, 6), date(2025, 3, 7), date(2025, 3, 8)]
    with pytest.raises(NoTuesdayOffered) as caught:
        first_tuesday(without)
    assert caught.value.dates_count == 3

    with pytest.raises(NoTuesdayOffered) as empty:
        first_tuesday([])
    assert empty.value.dates_count == 0


def test_intermodal_goal_accepted() -> None:
    document = changed(set_value("fixed_goals/pt_fare_intermodal_chf", 3.4))

    play_set = play_set_from_mapping(document, "fixture")

    assert play_set.fixed_goals["pt_fare_intermodal_chf"] == 3.4
    days = days_of(play_set)
    assert days
    assert all(day.goals["pt_fare_intermodal_chf"] == 3.4 for day in days)
    # An extra day may set it too; it is never a board decision's goal.
    extra = changed(add_extra_day(goals={"pt_fare_intermodal_chf": 0}))
    assert days_of(play_set_from_mapping(extra, "fixture"))[-1].goals["pt_fare_intermodal_chf"] == 0
    below = refusal(changed(set_value("fixed_goals/pt_fare_intermodal_chf", -1)))
    assert (below.field, below.value) == ("fixed_goals.pt_fare_intermodal_chf", -1)
    as_text = refusal(changed(set_value("fixed_goals/pt_fare_intermodal_chf", "3")))
    assert as_text.field == "fixed_goals.pt_fare_intermodal_chf"
    as_decision = refusal(changed(set_value("board/decisions/0/goal", "pt_fare_intermodal_chf")))
    assert as_decision.field == "board.decisions[0].goal"


def test_the_probe_is_a_few_days_of_working_day_with_the_same_inputs() -> None:
    probe, working_day = load("working-day-probe"), load("working-day")

    # The same city instance, day, goals and stock rule: the same instance version, routes,
    # travellers and solves as the full set's.
    assert (probe.scenario, probe.data) == (working_day.scenario, working_day.data)
    assert dict(probe.instance.parameters) == dict(working_day.instance.parameters)
    assert (probe.instance.name, probe.instance.dataset) == (
        working_day.instance.name,
        working_day.instance.dataset,
    )
    assert probe.day == working_day.day
    assert dict(probe.fixed_goals) == dict(working_day.fixed_goals)
    assert probe.stock_rule == working_day.stock_rule
    assert probe.board.decisions == working_day.board.decisions
    assert probe.extra_days == working_day.extra_days
    # Four cells at the extremes of D1 and D2, and the two extra days: 6 days, 78 solves.
    full = {day.id: day for day in days_of(working_day)}
    days = days_of(probe)
    assert [day.id for day in days] == [
        "d1-0_d2-0_d3-no_d4-10",
        "d1-0_d2-1_d3-no_d4-10",
        "d1-8_d2-0_d3-no_d4-10",
        "d1-8_d2-1_d3-no_d4-10",
        "model-default",
        "city-parking-5",
    ]
    assert len(days) * len(probe.day.levels) == 78
    # Each of its days is the full set's day of the same id, input for input.
    assert all(day == full[day.id] for day in days)


def test_a_scenario_2_set_names_the_integrated_fare_for_every_day() -> None:
    without = refusal(changed(set_value("scenario", 2)))
    assert (without.field, without.value) == ("fixed_goals.pt_fare_intermodal_chf", None)
    assert str(without) == (
        "Play set fixture: fixed_goals.pt_fare_intermodal_chf = None is refused: a scenario 2 "
        "set gives every day the integrated bike + public transport fare."
    )
    # On an extra day alone it is not the fare of every day.

    def on_the_reference_day_only(document: Document) -> None:
        document["scenario"] = 2
        document["extra_days"][0]["goals"]["pt_fare_intermodal_chf"] = 3.4

    assert refusal(changed(on_the_reference_day_only)).field == (
        "fixed_goals.pt_fare_intermodal_chf"
    )

    def with_the_fare(document: Document) -> None:
        document["scenario"] = 2
        document["fixed_goals"]["pt_fare_intermodal_chf"] = 0

    play_set = play_set_from_mapping(changed(with_the_fare), "fixture")
    assert play_set.scenario == 2
    assert all(day.goals["pt_fare_intermodal_chf"] == 0 for day in days_of(play_set))


def test_no_committed_set_is_a_scenario_2_set() -> None:
    for path in sorted(SETS.glob("*.yaml")):
        document = yaml.safe_load(path.read_text(encoding="utf-8"))
        assert "pt_fare_intermodal_chf" not in document["fixed_goals"]
