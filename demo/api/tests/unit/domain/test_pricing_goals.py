from pricing_demo.domain.pricing_rules import check_pricing_rules
from pricing_demo.domain.pricing_versions import (
    INTERMODAL_FARE,
    duplicated_goals,
    new_draft_goals,
)

RULE = "pt_fare_intermodal_chf_zero_or_more"


def test_intermodal_fare_rules() -> None:
    goals = new_draft_goals(None)

    assert INTERMODAL_FARE == "pt_fare_intermodal_chf"
    assert goals.pt_fare_intermodal_chf is None
    assert INTERMODAL_FARE not in goals.as_dict()
    assert RULE not in {item.rule for item in check_pricing_rules(goals)}

    for value in (0, 2.5):
        results = check_pricing_rules(goals.replacing({INTERMODAL_FARE: value}))
        rows = [item for item in results if item.rule == RULE]
        assert [(item.passed, item.field, item.value) for item in rows] == [
            (True, INTERMODAL_FARE, value)
        ]
        assert len(results) == 9

    failed = [
        item
        for item in check_pricing_rules(goals.replacing({INTERMODAL_FARE: -1}))
        if not item.passed
    ]
    assert [(item.rule, item.field, item.value, item.message) for item in failed] == [
        (
            RULE,
            INTERMODAL_FARE,
            -1,
            "Integrated bike + public transport fare must be 0 or more: now -1",
        )
    ]


def test_the_intermodal_fare_is_kept_duplicated_and_cleared() -> None:
    sealed = new_draft_goals(None).replacing({INTERMODAL_FARE: 3.2})

    assert new_draft_goals(sealed).pt_fare_intermodal_chf == 3.2
    assert duplicated_goals(sealed).pt_fare_intermodal_chf == 3.2
    assert sealed.replacing({INTERMODAL_FARE: None}).pt_fare_intermodal_chf is None
