from dataclasses import replace

import pytest

from pricing_demo.domain.build_plan import BUILD_STEPS, SLOT_STEPS, STEP_OUTPUTS
from pricing_demo.domain.build_verification import (
    BuildDescription,
    PairContent,
    compare_builds,
    compare_pair_constants,
    instance_pair_contents,
    report_lines,
    route_pair_contents,
)
from pricing_demo.domain.pair_constants import PairConstant
from pricing_demo.domain.runs import StepName

VERSION = "geneva-3km.v1"
# The four steps a build had before the routes and travellers became slot steps: the cases
# below compare them all, the by-pairs rule of the routes and travellers included.
PAIRED_STEPS = BUILD_STEPS + SLOT_STEPS
AB, CD = ("A", "B"), ("C", "D")


def hashes(seed: str) -> dict[StepName, dict[str, str]]:
    return {step: {name: f"{seed}-{name}" for name in STEP_OUTPUTS[step]} for step in PAIRED_STEPS}


def build(
    seed: str = "s",
    *,
    failed: frozenset[tuple[str, str]] = frozenset(),
    routes: dict[tuple[str, str], PairContent] | None = None,
    instance: dict[tuple[str, str], PairContent] | None = None,
) -> BuildDescription:
    return BuildDescription(
        hashes(seed),
        failed,
        routes if routes is not None else {AB: PairContent(("o1",)), CD: PairContent(("o2",))},
        instance
        if instance is not None
        else {AB: PairContent(("o1",), 3.0), CD: PairContent(("o2",), 4.0)},
    )


def test_two_builds_with_the_same_hashes_match() -> None:
    comparison = compare_builds(build(), build(), PAIRED_STEPS)

    assert comparison.matches
    lines = report_lines(VERSION, comparison)
    assert len(lines) == 5
    for line, step in zip(lines, PAIRED_STEPS, strict=False):
        assert line.startswith(f"{step.value}: match")
        for name in STEP_OUTPUTS[step]:
            assert f"{name} stored s-{name} rebuilt s-{name}" in line
    assert lines[-1] == f"verify-build {VERSION}: match"


def test_one_file_that_differs_makes_its_step_and_the_verdict_differ() -> None:
    rebuilt = build()
    files = {step: dict(found) for step, found in rebuilt.files.items()}
    files[StepName.HUBS]["hubs.geojson"] = "other"
    comparison = compare_builds(
        build(),
        BuildDescription(files, rebuilt.failed_pairs, rebuilt.route_pairs, rebuilt.instance_pairs),
        PAIRED_STEPS,
    )

    assert not comparison.matches
    lines = report_lines(VERSION, comparison)
    assert lines[0].startswith("area: match")
    assert lines[1].startswith("hubs: differ")
    assert "hubs.geojson stored s-hubs.geojson rebuilt other" in lines[1]
    assert "stations_hubs.geojson stored s-stations_hubs.geojson rebuilt s-" in lines[1]
    assert lines[-1] == f"verify-build {VERSION}: differ"


def test_a_pair_one_build_failed_is_reported_with_the_build_that_has_it_and_excluded() -> None:
    stored = build(failed=frozenset({CD}))
    # The other seed changes every file: steps 3 and 4 are decided by their pairs.
    rebuilt = build("t")
    files = {
        **rebuilt.files,
        **{step: stored.files[step] for step in (StepName.AREA, StepName.HUBS)},
    }
    rebuilt = BuildDescription(
        files, rebuilt.failed_pairs, rebuilt.route_pairs, rebuilt.instance_pairs
    )

    comparison = compare_builds(stored, rebuilt, PAIRED_STEPS)

    assert comparison.matches
    lines = report_lines(VERSION, comparison)
    assert lines[2].startswith("routes: match")
    assert "1 pair compared" in lines[2]
    assert "C>D only in the rebuilt build" in lines[2]
    assert lines[3].startswith("travellers_and_bikes: match")
    assert "C>D only in the rebuilt build" in lines[3]
    assert lines[-1] == f"verify-build {VERSION}: match"


def test_a_pair_failed_in_the_rebuild_is_listed_with_the_stored_build() -> None:
    rebuilt = build(failed=frozenset({AB}))

    lines = report_lines(VERSION, compare_builds(build(), rebuilt, PAIRED_STEPS))

    assert "A>B only in the stored build" in lines[2]


def test_a_compared_pair_with_another_demand_makes_step_four_differ() -> None:
    stored = build(failed=frozenset({CD}))
    rebuilt = build(
        failed=frozenset({CD}),
        instance={AB: PairContent(("o1",), 9.0), CD: PairContent(("o2",), 4.0)},
    )

    comparison = compare_builds(stored, rebuilt, PAIRED_STEPS)

    assert not comparison.matches
    lines = report_lines(VERSION, comparison)
    assert lines[2].startswith("routes: match")
    assert lines[3].startswith("travellers_and_bikes: differ")
    assert "A>B differs" in lines[3]


def test_a_compared_pair_with_other_options_makes_step_three_differ() -> None:
    stored = build(failed=frozenset({CD}))
    rebuilt = build(
        failed=frozenset({CD}), routes={AB: PairContent(("other",)), CD: PairContent(("o2",))}
    )

    assert not compare_builds(stored, rebuilt, PAIRED_STEPS).matches


def test_a_failure_in_the_stored_build_only_still_compares_by_pairs() -> None:
    stored = build(failed=frozenset({CD}))
    rebuilt = build("t")

    comparison = compare_builds(stored, rebuilt, PAIRED_STEPS)

    # The files differ (other seed) but the pairs both builds have are equal.
    assert [step.matches for step in comparison.steps][2:] == [True, True]
    assert not comparison.matches  # steps 1 and 2 differ


def test_steps_one_and_two_always_compare_their_files_even_with_failures() -> None:
    comparison = compare_builds(
        build(failed=frozenset({AB})), build("t", failed=frozenset({AB})), PAIRED_STEPS
    )

    assert [step.matches for step in comparison.steps[:2]] == [False, False]


def test_the_build_steps_compare_their_files_even_with_failed_pairs() -> None:
    comparison = compare_builds(
        build(failed=frozenset({AB})), build(failed=frozenset({AB})), BUILD_STEPS
    )

    assert [item.step for item in comparison.steps] == [StepName.AREA, StepName.HUBS]
    assert not any(item.by_pairs for item in comparison.steps)
    assert len(report_lines(VERSION, comparison)) == 3


def test_options_are_equal_when_only_their_ids_differ() -> None:
    def routes(arc_id: str) -> tuple[object, object]:
        arc = {"arc_id": arc_id, "total_travel_time_s": 10, "legs": []}
        return (
            {
                "od_results": [
                    {
                        "from_id": "A",
                        "to_id": "B",
                        "arc_pt_bike": [arc],
                        "arc_pt_only": [],
                        "arc_car": [],
                    }
                ]
            },
            {"arcs_geometry": {arc_id: [{"leg_idx": 0}]}},
        )

    assert route_pair_contents(*routes("1b")) == route_pair_contents(*routes("9b"))


def test_options_differ_when_their_geometry_differs() -> None:
    od = {
        "od_results": [
            {
                "from_id": "A",
                "to_id": "B",
                "arc_pt_bike": [],
                "arc_pt_only": [],
                "arc_car": [{"arc_id": "c", "total_travel_time_s": 1}],
            }
        ]
    }

    one = route_pair_contents(od, {"arcs_geometry": {"c": [1]}})
    two = route_pair_contents(od, {"arcs_geometry": {"c": [2]}})

    assert one != two
    assert set(one) == {AB}
    assert one[AB].demand is None
    assert "arc_id" not in one[AB].options[0]


def test_the_instance_reader_pairs_the_demand_with_the_arcs_of_the_pair() -> None:
    instance = {
        "OD_pairs": [{"origin": "A", "destination": "B", "demand": 5, "euclid_dist": 10}],
        "arcs_pt_bike": {"A_B": [{"arc_id": "1b", "t": 1}]},
        "arcs_pt_only": {},
        "car_paths": {"A_B": [{"arc_id": "c1", "t": 2}]},
    }

    found = instance_pair_contents(instance)

    assert set(found) == {AB}
    assert found[AB].demand == 5
    assert len(found[AB].options) == 2
    assert all("arc_id" not in option for option in found[AB].options)


@pytest.mark.parametrize("bad", [{}, {"od_results": [{"from_id": "A"}]}, None])
def test_a_malformed_routes_file_is_a_value_error(bad: object) -> None:
    with pytest.raises(ValueError, match="od_routes"):
        route_pair_contents(bad, {"arcs_geometry": {}})


@pytest.mark.parametrize("bad", [{}, {"OD_pairs": [{"origin": "A"}]}, None])
def test_a_malformed_instance_is_a_value_error(bad: object) -> None:
    with pytest.raises(ValueError, match="Instance_1"):
        instance_pair_contents(bad)


def constant(
    origin: str, destination: str, baseline: int = 10, parking: float = 2.5
) -> PairConstant:
    return PairConstant(origin, destination, baseline, parking)


def test_equal_pair_constants_match_and_add_one_line_before_the_verdict() -> None:
    stored = [constant("A", "B"), constant("C", "D", 20)]

    result = compare_pair_constants(stored, list(reversed(stored)))
    comparison = replace(compare_builds(build(), build(), PAIRED_STEPS), constants=result)

    assert result.matches
    assert result.compared == 2
    assert comparison.matches
    lines = report_lines(VERSION, comparison)
    assert len(lines) == 6
    assert lines[-2] == "pair constants: match (2 pairs compared)"
    assert lines[-1] == f"verify-build {VERSION}: match"


def test_a_pair_with_another_baseline_or_parking_time_differs() -> None:
    stored = [constant("A", "B"), constant("C", "D"), constant("E", "F")]
    rebuilt = [constant("A", "B", 11), constant("C", "D", parking=2.6), constant("E", "F")]

    result = compare_pair_constants(stored, rebuilt)
    comparison = replace(compare_builds(build(), build(), PAIRED_STEPS), constants=result)

    assert not result.matches
    assert result.differing == (("A", "B"), ("C", "D"))
    assert not comparison.matches
    lines = report_lines(VERSION, comparison)
    assert lines[-2] == "pair constants: differ (3 pairs compared); A>B differs; C>D differs"
    assert lines[-1] == f"verify-build {VERSION}: differ"


def test_a_pair_on_one_side_only_differs_and_names_its_side() -> None:
    result = compare_pair_constants([constant("A", "B")], [constant("A", "B"), constant("C", "D")])

    assert not result.matches
    assert result.compared == 1
    assert result.only_in == ((("C", "D"), "rebuilt"),)
    comparison = replace(compare_builds(build(), build(), PAIRED_STEPS), constants=result)
    assert report_lines(VERSION, comparison)[-2] == (
        "pair constants: differ (1 pair compared); C>D only in the rebuilt build"
    )


def test_a_comparison_without_constants_reports_as_before() -> None:
    comparison = compare_builds(build(), build(), PAIRED_STEPS)

    assert comparison.constants is None
    assert len(report_lines(VERSION, comparison)) == 5
