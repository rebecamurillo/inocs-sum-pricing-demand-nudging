"""Play sets: the days Play needs, written in one committed file per set (CAP-2, PA-5, PA-13,
PA-16, ARCHITECTURE.md § 3.3 and § 12).

A set names its city instance, its day grid and levels, the pricing goals held in every day, a
board of decisions whose cells are days, and extra days. The radius, the board, D3's value and
the levels live only in the set file: nothing here repeats one of its values.

`play_set_from_mapping` checks an already-parsed document and refuses a malformed one with
`PlaySetRefused`, which names the field (a dotted path such as `board.cells[3].d2`) and the
value. `days_of` lists the days of a set, each with a stable id. Pure: no I/O.
"""

import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import date, datetime
from itertools import product
from types import MappingProxyType
from typing import Literal, NoReturn, cast

from pricing_demo.domain.city_instances import PARAMETER_NAMES, Number
from pricing_demo.domain.day_grid import EVERY_ALLOWED, day_grid
from pricing_demo.domain.errors import DomainError
from pricing_demo.domain.pricing_versions import (
    DEFAULT_STOCK_SCALE,
    GOAL_NAMES,
    INTERMODAL_FARE,
    LEVEL_MAX,
    LEVEL_MIN,
    LEVEL_STEP,
    STOCK_RULES,
    STOCK_SCALE_MAX,
    STOCK_SCALE_MIN,
    StockRule,
)

Scenario = Literal[1, 2]
DataKind = Literal["sample", "computed"]
ExtraDayKind = Literal["model_default", "city_card"]
DayKind = Literal["cell", "model_default", "city_card"]

SCENARIOS: tuple[Scenario, ...] = (1, 2)
DATA_KINDS: tuple[DataKind, ...] = ("sample", "computed")
EXTRA_DAY_KINDS: tuple[ExtraDayKind, ...] = ("model_default", "city_card")
FIRST_TUESDAY = "first-tuesday"
# A stock scale multiplies the stations' stock (bounds and default in `pricing_versions`); a
# day off the board keeps today's stock.

TOP_LEVEL_KEYS = (
    "set",
    "scenario",
    "data",
    "instance",
    "day",
    "fixed_goals",
    "stock_rule",
    "board",
    "extra_days",
)
INSTANCE_KEYS = ("name", "dataset")
DAY_KEYS = ("from", "to", "every", "date", "levels")
BOARD_KEYS = ("decisions", "cells")
DECISION_KEYS = ("id", "label_key", "goal", "stock_scale", "options", "optional")
OPTION_KEYS = ("id", "value")
EXTRA_DAY_KEYS = ("id", "kind", "label_key", "goals", "based_on", "reference")

# An option or decision id is a segment of a day id, where `_` and `-` are the separators.
_SEGMENT = re.compile(r"[a-z0-9]+")
_EXTRA_DAY_ID = re.compile(r"[a-z0-9]+(-[a-z0-9]+)*")
# Quoted in the file: unquoted, YAML reads 0600 as the octal integer 384.
_HHMM = re.compile(r"([01][0-9]|2[0-3])[0-5][0-9]")
_ISO_DATE = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}")

Goals = Mapping[str, Number]


class PlaySetRefused(DomainError):
    def __init__(self, set_id: str, field: str, value: object, reason: str) -> None:
        self.set_id = set_id
        self.field = field
        self.value = value
        self.reason = reason
        super().__init__(f"Play set {set_id}: {field} = {value!r} is refused: {reason}.")


class PlaySetNotFound(DomainError):
    def __init__(self, set_id: str) -> None:
        self.set_id = set_id
        super().__init__(f"There is no Play set {set_id!r}.")


@dataclass(frozen=True)
class PlayInstance:
    """The city instance of a set: its name, its data set (`latest` or an id) and the
    parameters the set names; the others stay at the package defaults."""

    name: str
    dataset: str
    parameters: Mapping[str, Number]


@dataclass(frozen=True)
class PlayDayGrid:
    """The day of a set: `HHMM` times, the step in minutes, the date (`first-tuesday` or ISO)
    and the demand level of each grid time, in grid order."""

    from_: str
    to: str
    every: int
    date: str
    levels: Mapping[str, int]


@dataclass(frozen=True)
class BoardOption:
    id: str
    value: Number


@dataclass(frozen=True)
class BoardDecision:
    """One decision of the board: it sets a pricing goal or the stock scale."""

    id: str
    label_key: str
    goal: str | None
    stock_scale: bool
    options: tuple[BoardOption, ...]
    optional: bool

    @property
    def in_day_id(self) -> bool:
        """An optional decision with one option changes no day: it takes no id segment."""
        return not self.optional or len(self.options) > 1

    def option(self, option_id: str) -> BoardOption:
        return next(item for item in self.options if item.id == option_id)


@dataclass(frozen=True)
class Board:
    decisions: tuple[BoardDecision, ...]
    # Each cell maps a decision id to an option id; `cells: all` is resolved to the product.
    cells: tuple[Mapping[str, str], ...]


@dataclass(frozen=True)
class ExtraDay:
    id: str
    kind: ExtraDayKind
    label_key: str
    goals: Goals
    based_on: str | None
    reference: bool


@dataclass(frozen=True)
class PlaySet:
    id: str
    scenario: Scenario
    data: DataKind
    instance: PlayInstance
    day: PlayDayGrid
    fixed_goals: Goals
    stock_rule: StockRule
    board: Board
    extra_days: tuple[ExtraDay, ...]

    @property
    def reference_day_id(self) -> str:
        """The extra day the export's stops and reference sentences read (p2-2)."""
        return next(item.id for item in self.extra_days if item.reference)


@dataclass(frozen=True)
class PlayDay:
    id: str
    kind: DayKind
    label_key: str | None
    reference: bool
    options: Mapping[str, str]
    goals: Goals
    stock_scale: Number
    stock_rule: StockRule


def _frozen[K, V](items: Mapping[K, V]) -> Mapping[K, V]:
    return MappingProxyType(dict(items))


class _Reader:
    """Reads one document; every refusal names the set, the field and the value."""

    def __init__(self, set_id: str) -> None:
        self.set_id = set_id

    def refuse(self, field: str, value: object, reason: str) -> NoReturn:
        raise PlaySetRefused(self.set_id, field, value, reason)

    def mapping(self, value: object, field: str, keys: Sequence[str]) -> Mapping[str, object]:
        if not isinstance(value, Mapping):
            self.refuse(field, value, "it is not a map")
        for key in value:
            if key not in keys:
                self.refuse(field, key, f"the key is not one of {', '.join(keys)}")
        return cast(Mapping[str, object], value)

    def required(self, raw: Mapping[str, object], key: str, field: str) -> object:
        if key not in raw:
            self.refuse(field, None, "it is missing")
        return raw[key]

    def text(self, value: object, field: str) -> str:
        if not isinstance(value, str) or not value:
            self.refuse(field, value, "it is not a non-empty text")
        return value

    def number(self, value: object, field: str) -> Number:
        if isinstance(value, bool) or not isinstance(value, int | float):
            self.refuse(field, value, "it is not a number")
        return value

    def flag(self, value: object, field: str) -> bool:
        if not isinstance(value, bool):
            self.refuse(field, value, "it is not true or false")
        return value

    def items(self, value: object, field: str) -> list[object]:
        if not isinstance(value, list) or not value:
            self.refuse(field, value, "it is not a non-empty list")
        return value

    def choice[T](self, value: object, field: str, allowed: tuple[T, ...]) -> T:
        # By type too: `1.0 in (1, 2)` and `True in (1, 2)` hold in Python.
        if type(value) not in {type(item) for item in allowed} or value not in allowed:
            self.refuse(field, value, f"it is not one of {', '.join(map(str, allowed))}")
        return value

    def goals(self, value: object, field: str) -> Goals:
        """The goals a set holds: the eight of `GOAL_NAMES` and the optional integrated fare (a
        number 0 or more), which a board decision never sets."""
        raw = self.mapping(value, field, (*GOAL_NAMES, INTERMODAL_FARE))
        goals = {name: self.number(raw[name], f"{field}.{name}") for name in raw}
        if INTERMODAL_FARE in goals and goals[INTERMODAL_FARE] < 0:
            self.refuse(f"{field}.{INTERMODAL_FARE}", goals[INTERMODAL_FARE], "it is not 0 or more")
        return _frozen(goals)

    def segment(self, value: object, field: str) -> str:
        if not isinstance(value, str) or not _SEGMENT.fullmatch(value):
            self.refuse(field, value, "it is not a text of a-z and 0-9")
        return value

    def hhmm(self, value: object, field: str) -> str:
        if not isinstance(value, str) or not _HHMM.fullmatch(value):
            self.refuse(field, value, "it is not a quoted HHMM time")
        return value


def _minutes(hhmm: str) -> int:
    return int(hhmm[:2]) * 60 + int(hhmm[2:])


def _instance(reader: _Reader, value: object) -> PlayInstance:
    raw = reader.mapping(value, "instance", (*INSTANCE_KEYS, *PARAMETER_NAMES))
    name = reader.text(reader.required(raw, "name", "instance.name"), "instance.name")
    dataset = reader.text(reader.required(raw, "dataset", "instance.dataset"), "instance.dataset")
    parameters = {
        key: reader.number(raw[key], f"instance.{key}") for key in raw if key not in INSTANCE_KEYS
    }
    return PlayInstance(name, dataset, _frozen(parameters))


def _date(reader: _Reader, value: object) -> str:
    if isinstance(value, date) and not isinstance(value, datetime):
        return value.isoformat()
    if value == FIRST_TUESDAY:
        return FIRST_TUESDAY
    if isinstance(value, str) and _ISO_DATE.fullmatch(value):
        try:
            return date.fromisoformat(value).isoformat()
        except ValueError:
            pass
    reader.refuse("day.date", value, f"it is neither {FIRST_TUESDAY} nor a YYYY-MM-DD date")


def _day(reader: _Reader, value: object) -> PlayDayGrid:
    raw = reader.mapping(value, "day", DAY_KEYS)
    from_ = reader.hhmm(reader.required(raw, "from", "day.from"), "day.from")
    to = reader.hhmm(reader.required(raw, "to", "day.to"), "day.to")
    every = reader.required(raw, "every", "day.every")
    if isinstance(every, bool) or not isinstance(every, int) or every not in EVERY_ALLOWED:
        reader.refuse("day.every", every, f"the step is one of {EVERY_ALLOWED} min")
    if _minutes(to) <= _minutes(from_):
        reader.refuse("day.to", to, f"it is not after from {from_}")
    if (_minutes(to) - _minutes(from_)) % every:
        reader.refuse("day.to", to, f"it is not a whole number of {every} min after {from_}")
    day_date = _date(reader, reader.required(raw, "date", "day.date"))
    raw_levels = reader.required(raw, "levels", "day.levels")
    if not isinstance(raw_levels, Mapping):
        reader.refuse("day.levels", raw_levels, "it is not a map")
    grid = [item.time for item in day_grid(from_, to, every)]
    for time in raw_levels:
        if time not in grid:
            reader.refuse("day.levels", time, "the time is not a quoted HHMM of the day's grid")
    levels: dict[str, int] = {}
    for time in grid:
        level = raw_levels.get(time)
        if level is None:
            reader.refuse(f"day.levels.{time}", None, "the grid time has no level")
        if (
            isinstance(level, bool)
            or not isinstance(level, int)
            or not LEVEL_MIN <= level <= LEVEL_MAX
            or level % LEVEL_STEP
        ):
            reader.refuse(
                f"day.levels.{time}",
                level,
                f"a level is {LEVEL_MIN} to {LEVEL_MAX} %, in steps of {LEVEL_STEP}",
            )
        levels[time] = level
    return PlayDayGrid(from_, to, every, day_date, _frozen(levels))


def _options(
    reader: _Reader, value: object, field: str, stock_scale: bool
) -> tuple[BoardOption, ...]:
    options: list[BoardOption] = []
    for index, item in enumerate(reader.items(value, field)):
        at = f"{field}[{index}]"
        raw = reader.mapping(item, at, OPTION_KEYS)
        option_id = reader.segment(reader.required(raw, "id", f"{at}.id"), f"{at}.id")
        if any(option.id == option_id for option in options):
            reader.refuse(f"{at}.id", option_id, "another option of the decision has this id")
        option_value = reader.number(reader.required(raw, "value", f"{at}.value"), f"{at}.value")
        if stock_scale and not STOCK_SCALE_MIN <= option_value <= STOCK_SCALE_MAX:
            reader.refuse(
                f"{at}.value",
                option_value,
                f"a stock scale is {STOCK_SCALE_MIN} to {STOCK_SCALE_MAX}",
            )
        options.append(BoardOption(option_id, option_value))
    return tuple(options)


def _decisions(reader: _Reader, value: object) -> tuple[BoardDecision, ...]:
    decisions: list[BoardDecision] = []
    for index, item in enumerate(reader.items(value, "board.decisions")):
        at = f"board.decisions[{index}]"
        raw = reader.mapping(item, at, DECISION_KEYS)
        decision_id = reader.segment(reader.required(raw, "id", f"{at}.id"), f"{at}.id")
        if any(decision.id == decision_id for decision in decisions):
            reader.refuse(f"{at}.id", decision_id, "another decision has this id")
        label_key = reader.text(
            reader.required(raw, "label_key", f"{at}.label_key"), f"{at}.label_key"
        )
        stock_scale = reader.flag(raw.get("stock_scale", False), f"{at}.stock_scale")
        goal: str | None = None
        if "goal" in raw:
            goal = reader.choice(raw["goal"], f"{at}.goal", GOAL_NAMES)
        if (goal is None) == (not stock_scale):
            reader.refuse(at, decision_id, "a decision sets either a goal or the stock scale")
        if goal is not None and any(decision.goal == goal for decision in decisions):
            reader.refuse(f"{at}.goal", goal, "another decision sets this goal")
        if stock_scale and any(decision.stock_scale for decision in decisions):
            reader.refuse(f"{at}.stock_scale", True, "another decision sets the stock scale")
        optional = reader.flag(raw.get("optional", False), f"{at}.optional")
        options = _options(
            reader, reader.required(raw, "options", f"{at}.options"), f"{at}.options", stock_scale
        )
        decisions.append(
            BoardDecision(decision_id, label_key, goal, stock_scale, options, optional)
        )
    return tuple(decisions)


def _cell_id(decisions: Sequence[BoardDecision], cell: Mapping[str, str]) -> str:
    return "_".join(
        f"{decision.id}-{cell[decision.id]}"
        for decision in decisions
        if decision.in_day_id and decision.id in cell
    )


def _cells(
    reader: _Reader, value: object, decisions: tuple[BoardDecision, ...]
) -> tuple[Mapping[str, str], ...]:
    if value == "all":
        in_id = [decision for decision in decisions if decision.in_day_id]
        if not in_id:
            reader.refuse("board.cells", value, "no decision tells the days apart")
        combinations = product(*([option.id for option in item.options] for item in in_id))
        return tuple(
            _frozen({item.id: option for item, option in zip(in_id, combination, strict=True)})
            for combination in combinations
        )
    if not isinstance(value, list) or not value:
        reader.refuse("board.cells", value, "it is neither all nor a non-empty list of maps")
    by_id = {decision.id: decision for decision in decisions}
    cells: list[Mapping[str, str]] = []
    seen: set[str] = set()
    for index, item in enumerate(value):
        at = f"board.cells[{index}]"
        raw = reader.mapping(item, at, tuple(by_id))
        for decision in decisions:
            if decision.id not in raw:
                if not decision.optional:
                    reader.refuse(f"{at}.{decision.id}", None, "the cell names no option")
                continue
            option = raw[decision.id]
            if not any(item.id == option for item in decision.options):
                reader.refuse(f"{at}.{decision.id}", option, "it is not an option of the decision")
        cell = _frozen({key: cast(str, raw[key]) for key in by_id if key in raw})
        cell_id = _cell_id(decisions, cell)
        if not cell_id:
            reader.refuse(at, dict(cell), "the cell names no decision that tells the days apart")
        if cell_id in seen:
            reader.refuse(at, cell_id, "another cell is the same day")
        seen.add(cell_id)
        cells.append(cell)
    return tuple(cells)


def _board(reader: _Reader, value: object) -> Board:
    raw = reader.mapping(value, "board", BOARD_KEYS)
    decisions = _decisions(reader, reader.required(raw, "decisions", "board.decisions"))
    cells = _cells(reader, reader.required(raw, "cells", "board.cells"), decisions)
    return Board(decisions, cells)


def _extra_day(reader: _Reader, item: object, at: str) -> ExtraDay:
    raw = reader.mapping(item, at, EXTRA_DAY_KEYS)
    extra_id = reader.required(raw, "id", f"{at}.id")
    if not isinstance(extra_id, str) or not _EXTRA_DAY_ID.fullmatch(extra_id):
        reader.refuse(f"{at}.id", extra_id, "it is not words of a-z and 0-9 joined by -")
    kind = reader.choice(reader.required(raw, "kind", f"{at}.kind"), f"{at}.kind", EXTRA_DAY_KINDS)
    label_key = reader.text(reader.required(raw, "label_key", f"{at}.label_key"), f"{at}.label_key")
    goals = reader.goals(reader.required(raw, "goals", f"{at}.goals"), f"{at}.goals")
    based_on = raw.get("based_on")
    if based_on is not None:
        based_on = reader.text(based_on, f"{at}.based_on")
    reference = reader.flag(raw.get("reference", False), f"{at}.reference")
    return ExtraDay(extra_id, kind, label_key, goals, based_on, reference)


def _extra_days(reader: _Reader, value: object, cell_ids: set[str]) -> tuple[ExtraDay, ...]:
    if not isinstance(value, list):
        reader.refuse("extra_days", value, "it is not a list")
    extra_days: list[ExtraDay] = []
    for index, item in enumerate(value):
        extra = _extra_day(reader, item, f"extra_days[{index}]")
        if extra.id in cell_ids or any(other.id == extra.id for other in extra_days):
            reader.refuse(f"extra_days[{index}].id", extra.id, "another day has this id")
        extra_days.append(extra)
    by_id = {extra.id: extra for extra in extra_days}
    for index, extra in enumerate(extra_days):
        field = f"extra_days[{index}].based_on"
        seen = {extra.id}
        current = extra
        while current.based_on is not None:
            if current.based_on not in by_id:
                reader.refuse(field, extra.based_on, "it names no extra day of the set")
            if current.based_on in seen:
                reader.refuse(field, extra.based_on, "the based_on chain comes back to this day")
            seen.add(current.based_on)
            current = by_id[current.based_on]
    references = [extra.id for extra in extra_days if extra.reference]
    if len(references) != 1:
        reader.refuse("extra_days", references, "exactly one extra day is the reference day")
    return tuple(extra_days)


def play_set_from_mapping(raw: Mapping[str, object], set_id: str) -> PlaySet:
    """The set of an already-parsed document; `set_id` is its file name without `.yaml`.
    Refuses anything malformed with `PlaySetRefused`."""
    reader = _Reader(set_id)
    document = reader.mapping(raw, "(document)", TOP_LEVEL_KEYS)
    for key in TOP_LEVEL_KEYS:
        reader.required(document, key, key)
    if document["set"] != set_id:
        reader.refuse("set", document["set"], f"it differs from the file name {set_id}")
    scenario = reader.choice(document["scenario"], "scenario", SCENARIOS)
    data = reader.choice(document["data"], "data", DATA_KINDS)
    instance = _instance(reader, document["instance"])
    day = _day(reader, document["day"])
    fixed_goals = reader.goals(document["fixed_goals"], "fixed_goals")
    # Scenario 2 is the integrated ticket: a day without the fare would be a scenario 1 day,
    # and the page refuses a scenario 2 bundle that names none.
    if scenario == 2 and INTERMODAL_FARE not in fixed_goals:
        reader.refuse(
            f"fixed_goals.{INTERMODAL_FARE}",
            None,
            "a scenario 2 set gives every day the integrated bike + public transport fare",
        )
    stock_rule = reader.choice(document["stock_rule"], "stock_rule", STOCK_RULES)
    board = _board(reader, document["board"])
    cell_ids = {_cell_id(board.decisions, cell) for cell in board.cells}
    extra_days = _extra_days(reader, document["extra_days"], cell_ids)
    return PlaySet(
        set_id, scenario, data, instance, day, fixed_goals, stock_rule, board, extra_days
    )


def _cell_day(play_set: PlaySet, cell: Mapping[str, str]) -> PlayDay:
    goals = dict(play_set.fixed_goals)
    stock_scale = DEFAULT_STOCK_SCALE
    for decision in play_set.board.decisions:
        if decision.id not in cell:
            continue
        value = decision.option(cell[decision.id]).value
        if decision.goal is not None:
            goals[decision.goal] = value
        else:
            stock_scale = value
    return PlayDay(
        id=_cell_id(play_set.board.decisions, cell),
        kind="cell",
        label_key=None,
        reference=False,
        options=cell,
        goals=_frozen(goals),
        stock_scale=stock_scale,
        stock_rule=play_set.stock_rule,
    )


def _extra_day_of(play_set: PlaySet, extra: ExtraDay) -> PlayDay:
    by_id = {item.id: item for item in play_set.extra_days}
    chain = [extra]
    while chain[-1].based_on is not None:
        chain.append(by_id[chain[-1].based_on])
    goals = dict(play_set.fixed_goals)
    for item in reversed(chain):
        goals.update(item.goals)
    return PlayDay(
        id=extra.id,
        kind=extra.kind,
        label_key=extra.label_key,
        reference=extra.reference,
        options=_frozen({}),
        goals=_frozen(goals),
        stock_scale=DEFAULT_STOCK_SCALE,
        stock_rule=play_set.stock_rule,
    )


def days_of(play_set: PlaySet) -> tuple[PlayDay, ...]:
    """The cells in board order, then the extra days in file order. Goals: the fixed goals,
    then the cell's options or the `based_on` chain from its root down and the day's own."""
    cells = tuple(_cell_day(play_set, cell) for cell in play_set.board.cells)
    extras = tuple(_extra_day_of(play_set, extra) for extra in play_set.extra_days)
    return cells + extras
