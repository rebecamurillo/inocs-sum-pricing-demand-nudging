"""The Play bundle: one definition of every file, validated against JSON and against itself
across files, and the schema the web's types come from (CAP-1, PA-3, PA-13, PA-14, PA-15)."""

import dataclasses
import json
from collections.abc import Callable, Mapping
from pathlib import Path
from typing import Any

import pytest

from pricing_demo.domain.play_bundle import (
    Board,
    BoardCell,
    BoardDecision,
    BoardOption,
    BundleIndex,
    ByMode,
    City,
    CityFacts,
    Day,
    DayFile,
    DayFileStep,
    DayOffer,
    DayPair,
    Days,
    DayStep,
    DayTotals,
    EveningInputs,
    EveningStop,
    ExtraDay,
    Figure,
    Geometry,
    Hub,
    HubPays,
    IndexEntry,
    Leg,
    Line,
    Manifest,
    MoreBikes,
    NotSeparable,
    OtherOption,
    PairBlock,
    PairDayStep,
    PairModes,
    PairOffer,
    Pairs,
    PlayBundle,
    PlayBundleRefused,
    Provenance,
    QuietInputs,
    QuietStop,
    Route,
    Source,
    SplitOption,
    Station,
    StationBikes,
    StationState,
    StopPair,
    TravellerInputs,
    TravellerStop,
    WhoPays,
    check_bundle,
    check_index,
)
from pricing_demo.infrastructure.play_bundle.schema import (
    dump_document,
    main,
    parse_document,
    render_openapi_wrapper,
    render_schema,
)

SCHEMA_FILE = Path(__file__).resolve().parents[4] / "contracts" / "play-bundle.schema.json"
STEPS = ("0800", "0830")
CELL = "d1-low"
EXTRA = "model-default"
FLAT_EXTRA = f"flat-{EXTRA}"
DAY_IDS = (CELL, EXTRA, "flat", FLAT_EXTRA)

Document = dict[str, Any]


def fig(value: float | None = 1.0) -> Figure:
    return Figure(value, "simulation")


def by_mode() -> ByMode:
    return ByMode(fig(1.0), fig(2.0), Figure(3, "simulation", "largest-remainder"))


def per_day[T](make: Callable[[], T]) -> dict[str, T]:
    return {day_id: make() for day_id in DAY_IDS}


def day_step(time: str) -> DayStep:
    return DayStep(
        time=time,
        demand_level=100,
        travellers=by_mode(),
        riders_of_100=fig(12.5),
        bike_rides=fig(4),
        mean_bike_price_chf=Figure(1.2, "model"),
        price_vs_flat_same_trips_chf=Figure(-0.3, "demonstrator", "same-trips"),
        revenue_chf=fig(),
        cost_chf=fig(),
        till_chf=fig(),
        net_change_vs_flat=by_mode(),
        stations_empty_start=fig(2),
        stations_full_start=fig(0),
        stations_empty_end=fig(None),
        stations_full_end=fig(1),
    )


def totals(steps_present: tuple[str, ...] = STEPS) -> DayTotals:
    return DayTotals(
        travellers=by_mode(),
        till_chf=fig(),
        bike_rides=fig(8),
        riders_of_100=Figure(33, "simulation", "largest-remainder"),
        share_of_100=by_mode(),
        mean_bike_price_chf=Figure(1.1, "model"),
        price_vs_flat_same_trips_chf=fig(),
        net_change_vs_flat=by_mode(),
        steps_present=steps_present,
    )


def a_day(kind: str, flat_day_id: str | None) -> Day:
    steps = (day_step(STEPS[0]), None)
    if kind == "flat":
        return Day("flat", steps, totals(STEPS[:1]))
    if kind == "cell":
        return Day(
            "cell",
            steps,
            totals(STEPS[:1]),
            flat_day_id=flat_day_id,
            start_stock=(StationBikes("s1", fig(5)),),
            more_bikes=MoreBikes(fig(3), fig(0)),
        )
    return Day("extra", steps, totals(STEPS[:1]), flat_day_id=flat_day_id)


def manifest() -> Manifest:
    pair = StopPair("h1", "h2", "Cornavin", "Plainpalais")
    return Manifest(
        bundle_id="fixture-s1-sample-20261228",
        set="fixture",
        scenario=1,
        data="sample",
        exported_at="2026-12-28T10:00:00Z",
        step_minutes=30,
        steps=STEPS,
        day_length_steps=len(STEPS),
        flat_price_chf=Figure(2.0, "lab_input"),
        board=Board(
            decisions=(
                BoardDecision("d1", "play.d1", (BoardOption("low", 4, "ridership_weight"),)),
            ),
            cells=(BoardCell(CELL, {"d1": "low"}),),
        ),
        reference_day_id=EXTRA,
        extra_days=(ExtraDay(EXTRA, "model_default", "play.model_default"),),
        stops=(
            TravellerStop(
                STEPS[0],
                "traveller",
                pair,
                per_day(lambda: TravellerInputs(Figure(0.6, "model"), Figure(2.4, "model"))),
            ),
            QuietStop(STEPS[1], "quiet", pair, per_day(lambda: QuietInputs(fig(3)))),
            EveningStop(
                STEPS[1],
                "evening",
                per_day(lambda: (StationState("s1", "empty"), StationState("s2", "full"))),
                per_day(lambda: EveningInputs(fig(None))),
            ),
        ),
        city=CityFacts(
            city_name="Geneva",
            centre_name="Cornavin",
            radius_km=Figure(3, "lab_input"),
            hubs=fig(2),
            stations=fig(2),
            docks=fig(40),
            bikes_at_start=fig(20),
            pt_fare_chf=Figure(3.0, "real_city"),
            car_cost_per_km_chf=Figure(0.7, "lab_input"),
            ride_cost_chf=Figure(0.6, "lab_input"),
            parking_fee_chf=per_day(lambda: Figure(2.8, "lab_input")),
            sources=(Source("TPG fares", "https://www.tpg.ch"), Source("Lab", None)),
        ),
        provenance=Provenance(
            package_fingerprint="abc",
            solver_version="12.0.1",
            set_file_hash="def",
            instance_hash="123",
            dataset_hashes={"gtfs": "456"},
            rule_ids=("largest-remainder",),
        ),
    )


def pair_block() -> PairBlock:
    legs = (Leg("bus", "Cornavin", "Bel-Air"), Leg("bike", "Bel-Air", "Plainpalais"))
    step = PairDayStep(
        offers=(
            PairOffer(
                arc_id="7",
                trip_key="bus:Cornavin>Bel-Air|bike:Bel-Air>Plainpalais",
                legs=legs,
                minutes=fig(14),
                bike_price_chf=Figure(1.4, "model"),
                tipping_price_chf=Figure(1.9, "demonstrator", "tipping-price"),
                best_other="pt_only",
                minutes_saved_vs_best_other=fig(6),
                status="carried",
            ),
        ),
        split=(SplitOption("7", "pt_bike", fig(3), fig(2)),),
    )
    return PairBlock(
        origin_hub="h1",
        destination_hub="h2",
        days=per_day(lambda: {STEPS[0]: step}),
        steps={
            STEPS[0]: PairModes(
                pt_only=(OtherOption("3", fig(20), Figure(3.0, "real_city")),),
                car=(OtherOption("9", fig(12), fig(4.2)),),
            )
        },
    )


def day_file() -> DayFile:
    return DayFile(
        steps=(
            DayFileStep(
                time=STEPS[0],
                pairs=(
                    DayPair(
                        "h1",
                        "h2",
                        by_mode(),
                        (
                            DayOffer(
                                "7",
                                Figure(1.4, "model"),
                                (Leg("bus", "A", "B"),),
                                fig(2),
                                "carried",
                            ),
                        ),
                    ),
                ),
                stations_end=(StationBikes("s1", fig(4)),),
            ),
            None,
        )
    )


def bundle() -> PlayBundle:
    return PlayBundle(
        manifest=manifest(),
        city=City(
            hubs=(Hub("h1", "Cornavin", 46.21, 6.14), Hub("h2", "Plainpalais", 46.19, 6.14)),
            stations=(Station("s1", 46.2, 6.15, fig(20), fig(10)),),
            lines=(Line("h1", "h2"),),
        ),
        days=Days(
            {
                CELL: a_day("cell", "flat"),
                EXTRA: a_day("extra", FLAT_EXTRA),
                "flat": a_day("flat", None),
                FLAT_EXTRA: a_day("flat", None),
            }
        ),
        day_files={day_id: day_file() for day_id in DAY_IDS},
        pairs=Pairs(traveller=pair_block(), worked_example=pair_block()),
        geometry=Geometry(
            {f"{STEPS[0]}/7": Route("pt_bike", ((46.21, 6.14), (46.19, 6.145)))},
        ),
        who_pays=WhoPays(
            {
                CELL: {"h1": HubPays("Cornavin", fig(0.2), fig(3), fig(1))},
                EXTRA: NotSeparable(True),
                "flat": NotSeparable(True),
                FLAT_EXTRA: NotSeparable(True),
            }
        ),
    )


def index() -> BundleIndex:
    return BundleIndex(
        default="b1",
        bundles=(
            IndexEntry("b1", "fixture", 1, "sample", "2026-12-28T10:00:00Z", "a1b2c3d4e5f6", None),
            IndexEntry("b2", "fixture", 2, "sample", "2026-12-28T11:00:00Z", "a1b2c3d4e5f6", "b1"),
        ),
    )


def documents() -> dict[str, object]:
    whole = bundle()
    return {
        "manifest.json": whole.manifest,
        "city.json": whole.city,
        "days.json": whole.days,
        "day.json": whole.day_files[CELL],
        "pairs.json": whole.pairs,
        "geometry.json": whole.geometry,
        "who-pays.json": whole.who_pays,
        "index.json": index(),
    }


def as_json(value: object) -> Document:
    loaded = json.loads(dump_document(value))
    assert isinstance(loaded, dict)
    return loaded


def refused_document(kind: str, document: Document) -> PlayBundleRefused:
    with pytest.raises(PlayBundleRefused) as caught:
        parse_document(kind, json.dumps(document))
    return caught.value


def refused_bundle(whole: PlayBundle) -> PlayBundleRefused:
    with pytest.raises(PlayBundleRefused) as caught:
        check_bundle(whole)
    return caught.value


def with_manifest(**changes: Any) -> PlayBundle:
    whole = bundle()
    return dataclasses.replace(whole, manifest=dataclasses.replace(whole.manifest, **changes))


def with_day(day_id: str, **changes: Any) -> PlayBundle:
    whole = bundle()
    days = dict(whole.days.days)
    days[day_id] = dataclasses.replace(days[day_id], **changes)
    return dataclasses.replace(whole, days=Days(days))


def with_stop_inputs(index_: int, inputs: Mapping[str, Any]) -> PlayBundle:
    whole = bundle()
    stops: list[Any] = list(whole.manifest.stops)
    stops[index_] = dataclasses.replace(stops[index_], inputs=inputs)
    return with_manifest(stops=tuple(stops))


def first_day_totals(document: Document) -> Document:
    day = document["days"][CELL]
    assert isinstance(day, dict)
    totals_ = day["totals"]
    assert isinstance(totals_, dict)
    return totals_


# AC1


def test_models_round_trip() -> None:
    check_bundle(bundle())
    check_index(index())
    for kind, value in documents().items():
        text = dump_document(value)

        assert parse_document(kind, text) == value, kind
    assert '"rule":null' in dump_document(fig())
    with pytest.raises(dataclasses.FrozenInstanceError):
        fig().value = 2  # type: ignore[misc]
    with pytest.raises(dataclasses.FrozenInstanceError):
        bundle().manifest.steps = ()  # type: ignore[misc]


# AC3


def test_refusals() -> None:
    no_producer = as_json(bundle().city)
    del no_producer["stations"][0]["capacity"]["producer"]
    assert "producer" in refused_document("city.json", no_producer).field

    stations_in_totals = as_json(bundle().days)
    first_day_totals(stations_in_totals)["stations_empty_start"] = {
        "value": 2,
        "producer": "simulation",
    }
    assert "stations_empty_start" in refused_document("days.json", stations_in_totals).field

    short = with_day(CELL, steps=(day_step(STEPS[0]),))
    refusal = refused_bundle(short)
    assert (refusal.document, refusal.field, refusal.value) == (
        "days.json",
        f"days.{CELL}.steps",
        1,
    )

    whole = bundle()
    short_file = dataclasses.replace(
        whole, day_files={**whole.day_files, EXTRA: DayFile(steps=(None,))}
    )
    assert refused_bundle(short_file).document == f"day-{EXTRA}.json"


def test_a_string_is_not_a_number_and_an_unknown_producer_is_refused() -> None:
    city = as_json(bundle().city)
    city["stations"][0]["capacity"]["value"] = "20"
    refused_document("city.json", city)

    city = as_json(bundle().city)
    city["stations"][0]["capacity"]["producer"] = "guess"
    refused_document("city.json", city)


@pytest.mark.parametrize("number", ["NaN", "Infinity", "-Infinity"])
def test_nan_and_infinity_are_neither_parsed_nor_written(number: str) -> None:
    text = dump_document(bundle().city).replace('"lat":46.2', f'"lat":{number}', 1)
    assert number in text
    with pytest.raises(PlayBundleRefused):
        parse_document("city.json", text)
    with pytest.raises(PlayBundleRefused):
        dump_document(dataclasses.replace(fig(), value=float(number)))


# AC4


def test_totals_net_change() -> None:
    days = as_json(bundle().days)
    assert set(first_day_totals(days)["net_change_vs_flat"]) == {"pt_bike", "pt_only", "car"}
    assert parse_document("days.json", json.dumps(days)) == bundle().days

    del first_day_totals(days)["net_change_vs_flat"]
    assert "net_change_vs_flat" in refused_document("days.json", days).field

    days = as_json(bundle().days)
    del first_day_totals(days)["net_change_vs_flat"]["car"]["producer"]
    refused_document("days.json", days)


# AC5


@pytest.mark.parametrize("name", ["riders_of_100", "share_of_100"])
def test_totals_riders_of_100(name: str) -> None:
    days = as_json(bundle().days)
    totals_ = first_day_totals(days)
    assert totals_["riders_of_100"]["producer"] == "simulation"
    assert {mode: item["producer"] for mode, item in totals_["share_of_100"].items()} == {
        "pt_bike": "simulation",
        "pt_only": "simulation",
        "car": "simulation",
    }

    del totals_[name]
    assert name in refused_document("days.json", days).field


# AC6


def test_contract_keys() -> None:
    inputs = dict(bundle().manifest.stops[0].inputs)
    del inputs[FLAT_EXTRA]
    refusal = refused_bundle(with_stop_inputs(0, inputs))
    assert (refusal.field, refusal.value) == ("stops[0].inputs", FLAT_EXTRA)

    pairs = as_json(bundle().pairs)
    del pairs["traveller"]["days"][CELL][STEPS[0]]["offers"][0]["arc_id"]
    assert "arc_id" in refused_document("pairs.json", pairs).field

    for mode in ("pt_only", "car"):
        pairs = as_json(bundle().pairs)
        del pairs["worked_example"]["steps"][STEPS[0]][mode][0]["arc_id"]
        assert "arc_id" in refused_document("pairs.json", pairs).field

    entry = as_json(index())
    del entry["bundles"][0]["exported_at"]
    assert "exported_at" in refused_document("index.json", entry).field


# AC7


def test_stops_inputs_cover_flat_days() -> None:
    whole = bundle()
    assert all(FLAT_EXTRA in stop.inputs for stop in whole.manifest.stops)
    assert whole.days.days[EXTRA].flat_day_id == FLAT_EXTRA

    for index_ in range(len(whole.manifest.stops)):
        inputs = dict(whole.manifest.stops[index_].inputs)
        del inputs[FLAT_EXTRA]
        assert refused_bundle(with_stop_inputs(index_, inputs)).value == FLAT_EXTRA

    refusal = refused_bundle(with_day(EXTRA, flat_day_id=CELL))
    assert (refusal.field, refusal.value) == (f"days.{EXTRA}.flat_day_id", CELL)
    assert refused_bundle(with_day(EXTRA, flat_day_id="nowhere")).value == "nowhere"
    assert refused_bundle(with_day(EXTRA, flat_day_id=None)).value is None
    assert refused_bundle(with_day(FLAT_EXTRA, flat_day_id="flat")).value == "flat"


# AC8


def test_totals_steps_present() -> None:
    days = as_json(bundle().days)
    del first_day_totals(days)["steps_present"]
    assert "steps_present" in refused_document("days.json", days).field

    outside = with_day(CELL, totals=totals(("0800", "0900")))
    refusal = refused_bundle(outside)
    assert (refusal.field, refusal.value) == (f"days.{CELL}.totals.steps_present", "0900")


# AC9


def test_stops_inputs_match_days_json() -> None:
    inputs = dict(bundle().manifest.stops[1].inputs)
    del inputs[CELL]
    assert refused_bundle(with_stop_inputs(1, inputs)).reason == "the day of days.json is missing"

    inputs = {**bundle().manifest.stops[1].inputs, "d1-high": QuietInputs(fig(1))}
    refusal = refused_bundle(with_stop_inputs(1, inputs))
    assert (refusal.value, refusal.reason) == ("d1-high", "it is not a day of days.json")

    whole = bundle()
    evening = whole.manifest.stops[2]
    assert isinstance(evening, EveningStop)
    stations = {**evening.stations, "d1-high": ()}
    stops = (*whole.manifest.stops[:2], dataclasses.replace(evening, stations=stations))
    refusal = refused_bundle(with_manifest(stops=stops))
    assert (refusal.field, refusal.value) == ("stops[2].stations", "d1-high")


# The other rules between files


def test_the_grid_and_the_step_times_must_agree() -> None:
    assert refused_bundle(with_manifest(steps=("800", "0830"))).field == "steps[0]"
    assert refused_bundle(with_manifest(day_length_steps=3)).field == "day_length_steps"

    misplaced = with_day(CELL, steps=(None, day_step(STEPS[0])))
    refusal = refused_bundle(misplaced)
    assert (refusal.field, refusal.value) == (f"days.{CELL}.steps[1].time", STEPS[0])

    stops = list(bundle().manifest.stops)
    stops[0] = dataclasses.replace(stops[0], time="0900")
    assert refused_bundle(with_manifest(stops=tuple(stops))).field == "stops[0].time"
    stops[0] = dataclasses.replace(stops[0], time="9h00")
    assert refused_bundle(with_manifest(stops=tuple(stops))).value == "9h00"


def test_day_files_pairs_and_geometry_must_name_the_days_and_steps() -> None:
    whole = bundle()
    files = dict(whole.day_files)
    del files["flat"]
    refusal = refused_bundle(dataclasses.replace(whole, day_files=files))
    assert (refusal.document, refusal.value) == ("day-{id}.json", "flat")

    block = pair_block()
    days = dict(block.days)
    del days[FLAT_EXTRA]
    pairs = Pairs(traveller=pair_block(), worked_example=dataclasses.replace(block, days=days))
    refusal = refused_bundle(dataclasses.replace(whole, pairs=pairs))
    assert (refusal.field, refusal.value) == ("worked_example.days", FLAT_EXTRA)

    days = {**block.days, CELL: {"8:00": block.days[CELL][STEPS[0]]}}
    pairs = Pairs(traveller=dataclasses.replace(block, days=days), worked_example=pair_block())
    assert refused_bundle(dataclasses.replace(whole, pairs=pairs)).value == "8:00"

    steps = {"8:00": block.steps[STEPS[0]]}
    pairs = Pairs(traveller=dataclasses.replace(block, steps=steps), worked_example=pair_block())
    assert refused_bundle(dataclasses.replace(whole, pairs=pairs)).field == "traveller.steps"

    geometry = Geometry({"7": Route("car", ())})
    refusal = refused_bundle(dataclasses.replace(whole, geometry=geometry))
    assert (refusal.document, refusal.value) == ("geometry.json", "7")


def test_the_index_default_names_one_of_its_bundles() -> None:
    with pytest.raises(PlayBundleRefused) as caught:
        check_index(dataclasses.replace(index(), default="b9"))

    assert caught.value.field == "default"
    assert "index.json" in str(caught.value)


def test_a_document_that_is_not_json_is_refused() -> None:
    assert refused_document("geometry.json", {"routes": [], "extra": 1}).document == (
        "geometry.json"
    )
    with pytest.raises(PlayBundleRefused):
        parse_document("days.json", "not json")


# The schema


def test_the_committed_schema_is_what_the_definition_generates() -> None:
    schema = render_schema()

    assert SCHEMA_FILE.read_text(encoding="utf-8") == schema, (
        "contracts/play-bundle.schema.json is stale. Run 'make contract'."
    )
    definitions = json.loads(schema)["$defs"]
    assert definitions["DayTotals"]["additionalProperties"] is False
    assert definitions["Figure"]["required"] == ["value", "producer"]
    assert json.loads(schema)["x-documents"]["days.json"] == {"$ref": "#/$defs/Days"}


def test_the_openapi_wrapper_holds_the_same_definitions() -> None:
    wrapper = json.loads(render_openapi_wrapper())
    schema = json.loads(render_schema())

    assert sorted(wrapper["components"]["schemas"]) == sorted(schema["$defs"])
    assert wrapper["components"]["schemas"]["Days"]["properties"]["days"][
        "additionalProperties"
    ] == {"$ref": "#/components/schemas/Day"}


def test_main_writes_both_files_and_refuses_wrong_arguments(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    schema, wrapper = tmp_path / "schema.json", tmp_path / "wrapper.json"

    assert main([str(schema), str(wrapper)]) == 0
    assert schema.read_text(encoding="utf-8") == render_schema()
    assert wrapper.read_text(encoding="utf-8") == render_openapi_wrapper()
    assert main([str(schema)]) == 2
    assert "usage:" in capsys.readouterr().err


def test_city_intermodal_fare() -> None:
    scenario_1 = bundle()
    assert scenario_1.manifest.city.pt_fare_intermodal_chf is None
    assert as_json(scenario_1.manifest)["city"]["pt_fare_intermodal_chf"] is None

    city = dataclasses.replace(
        scenario_1.manifest.city, pt_fare_intermodal_chf=Figure(3.4, "lab_input")
    )
    scenario_2 = with_manifest(scenario=2, city=city)
    check_bundle(scenario_2)
    written = as_json(scenario_2.manifest)["city"]

    assert written["pt_fare_intermodal_chf"] == {
        "value": 3.4,
        "producer": "lab_input",
        "rule": None,
    }
    assert written["pt_fare_intermodal_chf"].keys() == written["pt_fare_chf"].keys()
    assert parse_document("manifest.json", dump_document(scenario_2.manifest)) == (
        scenario_2.manifest
    )
    definition = json.loads(render_schema())["$defs"]["CityFacts"]["properties"]
    assert {"$ref": "#/$defs/Figure"} in definition["pt_fare_intermodal_chf"]["anyOf"]
    assert {"type": "null"} in definition["pt_fare_intermodal_chf"]["anyOf"]
