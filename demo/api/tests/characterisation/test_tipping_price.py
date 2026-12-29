"""Rule `tipping-price v1` on the unmodified package: the adapter's tipping prices are the
package's own `compute_p_off` values (`optimizer/p_off.py:79-80`) at the slot's fares, read on
the committed tiny instance and on copies of it; the package itself is the oracle."""

import copy
import json
import threading
from pathlib import Path
from typing import Any

import pytest

from pricing_demo.application.ports.tipping_prices import TippingPriceRequest
from pricing_demo.domain.tipping_prices import TippingPrice
from pricing_demo.infrastructure.pricing_model.stage_child import StageChild
from pricing_demo.infrastructure.pricing_model.stage_spec import SPEC_FILE
from pricing_demo.infrastructure.pricing_model.tipping_prices import PackageTippingPrices
from tests.contract.test_tipping_price_port import INSTANCE, OFFERED

pytestmark = pytest.mark.characterisation

# The package's defaults of `compute_p_off` (`p_off.py:5`), which the oracle runs at.
DEFAULT_P_BAR, DEFAULT_TOL = 1.0, 0.5


def committed() -> dict[str, Any]:
    instance: dict[str, Any] = json.loads(INSTANCE.read_text(encoding="utf-8"))
    return instance


def priced(
    folder: Path, instance: dict[str, Any], pt_fare: float = 2.0, parking: float = 2.8
) -> dict[str, TippingPrice]:
    """The adapter's tipping prices of the three offered arcs of `instance`, by arc id."""
    folder.mkdir(parents=True)
    (folder / "Instance_1.json").write_text(json.dumps(instance), encoding="utf-8")
    outcome = PackageTippingPrices(StageChild()).compute(
        TippingPriceRequest("run-1", folder, OFFERED, pt_fare, parking, 0.0), threading.Event()
    )
    assert outcome.failure_code is None, (outcome.failure_reason, outcome.log_excerpt)
    return {price.arc_id: price for price in outcome.prices}


def oracle(instance: dict[str, Any], folder: Path, **settings: float) -> dict[str, Any]:
    """The package's `compute_p_off` on `instance`, called directly. Imported here, not at the
    top: `make check` collects this module and must not load the package."""
    from sum_nsm_dynamic_pricing.optimizer.p_off import compute_p_off
    from sum_nsm_dynamic_pricing.optimizer.parser import parse_json_instance

    path = folder / "oracle.json"
    path.write_text(json.dumps(instance), encoding="utf-8")
    return compute_p_off(parse_json_instance(str(path)), **settings)  # type: ignore[no-any-return]


def test_off_equals_p_needed(tmp_path: Path) -> None:
    stored = priced(tmp_path / "full", committed())
    unclamped = oracle(
        committed(), tmp_path, P_bar=-1000, tol=0, pt_price=2.0, parking_fee=2.8,
        pt_price_intermodal=2.0,
    )  # fmt: skip

    assert {arc: price.tipping_price_chf for arc, price in stored.items()} == {
        arc: unclamped["p_off"][(int(o), int(d), arc)] for o, d, arc in OFFERED
    }
    assert [round(stored[arc].tipping_price_chf or 0.0, 6) for _, _, arc in OFFERED] == [
        0.072569,
        0.145138,
        0.145138,
    ]

    # Without its public transport competitor every arc's bound is above the package's default
    # floor: there, the stored value is the package's `off` at its defaults, less its margin.
    no_pt = committed()
    no_pt["arcs_pt_only"] = {}
    stored = priced(tmp_path / "no_pt", no_pt)
    at_defaults = oracle(no_pt, tmp_path, pt_price=2.0, parking_fee=2.8)["p_off"]
    above = {
        arc: off - DEFAULT_TOL
        for (_, _, arc), off in at_defaults.items()
        if off - DEFAULT_TOL > DEFAULT_P_BAR
    }
    assert sorted(above) == ["a1b", "a2b", "a3b"]
    for arc, value in above.items():
        assert stored[arc].tipping_price_chf == pytest.approx(value, abs=1e-12)


def test_best_other(tmp_path: Path) -> None:
    no_pt, no_car, both_clamped = committed(), committed(), committed()
    no_pt["arcs_pt_only"] = {}
    no_car["car_paths"] = {}
    # Both competitors of the pair 1 → 0 so cheap that both bounds clamp at the floor: a tie.
    both_clamped["car_paths"]["1_0"][0]["total_travel_cost"] = -1e6
    both_clamped["arcs_pt_only"]["1_0"][0]["total_travel_time_min"] = -1e6

    assert {p.best_other for p in priced(tmp_path / "a", committed()).values()} == {"pt_only"}
    assert {p.best_other for p in priced(tmp_path / "b", no_pt).values()} == {"car"}
    assert {p.best_other for p in priced(tmp_path / "c", no_car).values()} == {"pt_only"}
    tie = priced(tmp_path / "d", both_clamped)
    assert [(tie[arc].tipping_price_chf, tie[arc].best_other) for arc in ("a1b", "a2b")] == [
        (None, "pt_only"),
        (None, "pt_only"),
    ]


def test_uses_day_fares(tmp_path: Path) -> None:
    # At a public transport fare of CHF 5 the car is the cheaper to beat at parking CHF 2.8 and
    # public transport at parking CHF 5: the slot's parking fee reaches the package.
    at_default = priced(tmp_path / "a", committed(), pt_fare=5.0, parking=2.8)
    at_five = priced(tmp_path / "b", committed(), pt_fare=5.0, parking=5.0)

    for _, _, arc in OFFERED:
        assert at_default[arc].tipping_price_chf != at_five[arc].tipping_price_chf
        assert (at_default[arc].best_other, at_five[arc].best_other) == ("car", "pt_only")
    spec = json.loads((tmp_path / "b" / SPEC_FILE).read_text(encoding="utf-8"))
    assert spec["step"] == "tipping_prices"
    assert spec["tipping"] == {
        "P_bar": -1000.0,
        "tol": 0.0,
        "pt_price": 5.0,
        "parking_fee": 5.0,
        "pt_price_intermodal": None,
        "dep_cost": 0.0,
    }
    # Each value is the package's own at the slot's fares, not at its defaults (2, 2.8).
    expected = oracle(
        committed(), tmp_path, P_bar=-1000, tol=0, pt_price=5.0, parking_fee=5.0,
        pt_price_intermodal=5.0,
    )["p_off"]  # fmt: skip
    for o, d, arc in OFFERED:
        assert at_five[arc].tipping_price_chf == expected[(int(o), int(d), arc)]


def test_disabled_arc_stored_null(tmp_path: Path) -> None:
    # `a2b` without its bicycle leg and its station deltas: the package counts no bike leg and
    # disables it (`p_off.py:73-77`).
    disabled = committed()
    (arc,) = [item for item in disabled["arcs_pt_bike"]["1_0"] if item["arc_id"] == "a2b"]
    arc["legs"] = [leg for leg in arc["legs"] if leg["mode"] != "BICYCLE"]
    disabled["delta_ia"]["a2b"] = {}
    assert (1, 0, "a2b") in oracle(disabled, tmp_path, P_bar=-1000, tol=0)["disable"]

    found = priced(tmp_path / "a", disabled)

    assert (found["a2b"].tipping_price_chf, found["a2b"].best_other) == (None, "pt_only")
    assert found["a1b"].tipping_price_chf is not None

    # The pair 0 → 1 with no competitor at all: skipped, no price and no best other.
    skipped = committed()
    del skipped["car_paths"]["0_1"]
    del skipped["arcs_pt_only"]["0_1"]

    found = priced(tmp_path / "b", skipped)

    assert (found["a3b"].tipping_price_chf, found["a3b"].best_other) == (None, None)
    assert found["a1b"].best_other == "pt_only"

    # A car so cheap that the bound falls below the floor: clamped, stored as null.
    cheap = copy.deepcopy(committed())
    cheap["car_paths"]["1_0"][0]["total_travel_cost"] = -1e6

    found = priced(tmp_path / "c", cheap)

    for name in ("a1b", "a2b"):
        assert (found[name].tipping_price_chf, found[name].best_other) == (None, "car")
    assert found["a3b"].tipping_price_chf is not None


def test_intermodal_fare_passed(tmp_path: Path) -> None:
    """Story p5-1, AC9: `compute_p_off` receives the integrated fare as `pt_price_intermodal`
    when the goal is set, and None (the package's own "the PT fare") when it is null."""

    def run(folder: Path, intermodal: float | None) -> tuple[dict[str, Any], dict[str, Any]]:
        folder.mkdir(parents=True)
        (folder / "Instance_1.json").write_text(json.dumps(committed()), encoding="utf-8")
        outcome = PackageTippingPrices(StageChild()).compute(
            TippingPriceRequest("run-1", folder, OFFERED, 2.0, 2.8, 0.0, intermodal),
            threading.Event(),
        )
        assert outcome.failure_code is None, (outcome.failure_reason, outcome.log_excerpt)
        spec = json.loads((folder / SPEC_FILE).read_text(encoding="utf-8"))
        prices = {price.arc_id: price.tipping_price_chf for price in outcome.prices}
        return spec["tipping"], prices

    set_spec, set_prices = run(tmp_path / "set", 1.0)
    null_spec, null_prices = run(tmp_path / "null", None)

    assert set_spec["pt_price_intermodal"] == 1.0
    assert set_spec["pt_price"] == 2.0
    assert null_spec["pt_price_intermodal"] is None
    at_set = oracle(
        committed(), tmp_path, P_bar=-1000, tol=0, pt_price=2.0, parking_fee=2.8,
        pt_price_intermodal=1.0,
    )["p_off"]  # fmt: skip
    # The package's default `pt_price_intermodal` is None.
    at_null = oracle(committed(), tmp_path, P_bar=-1000, tol=0, pt_price=2.0, parking_fee=2.8)[
        "p_off"
    ]
    for o, d, arc in OFFERED:
        assert set_prices[arc] == at_set[(int(o), int(d), arc)]
        assert null_prices[arc] == at_null[(int(o), int(d), arc)]
        assert set_prices[arc] != null_prices[arc]
