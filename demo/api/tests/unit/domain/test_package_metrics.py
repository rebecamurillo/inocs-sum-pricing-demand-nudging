from pricing_demo.domain.package_metrics import PACKAGE_METRIC_UNITS, package_metrics


def test_the_metrics_come_in_the_notebooks_order_whatever_the_order_of_the_record() -> None:
    record = dict.fromkeys(sorted(PACKAGE_METRIC_UNITS, reverse=True), 1.5)

    found = package_metrics({**record, "Instance Name": "x.json"})

    assert [item.name for item in found] == list(PACKAGE_METRIC_UNITS)
    assert [item.name for item in found][:3] == ["Solution Time (s)", "Obj Value", "Gap (%)"]


def test_a_value_is_the_packages_own_with_its_unit_and_source() -> None:
    by_name = {item.name: item.number for item in package_metrics({"Revenue": 94631.28})}

    number = by_name["Revenue"]
    assert number is not None
    assert (number.value, number.unit) == (94631.28, "package_money")
    assert (number.source, number.group) == ("package_summary", "advanced")


def test_the_transfers_are_in_minutes() -> None:
    assert PACKAGE_METRIC_UNITS["Avg Number of Transfers (PT Only)"] == "minutes"


def test_a_missing_null_or_unreadable_value_is_no_number_and_zero_is_one() -> None:
    record = {"z_max": None, "z_min": 0.0, "p_max": "high", "p_min": True}
    by_name = {item.name: item.number for item in package_metrics(record)}

    assert by_name["z_min"] is not None
    assert [by_name[name] for name in ("z_max", "p_max", "p_min", "Profit")] == [None] * 4


def test_no_stored_summary_has_no_metric() -> None:
    assert package_metrics(None) == ()
