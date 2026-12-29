"""The TippingPrices port: one suite, run against the fake (in `make test`) and against the real
adapter on the committed tiny instance (marker `characterisation`, in `make test-model`)."""

import shutil
import threading
from dataclasses import dataclass
from pathlib import Path

import pytest

from pricing_demo.application.ports.tipping_prices import (
    TippingPriceOutcome,
    TippingPriceRequest,
    TippingPrices,
)
from pricing_demo.domain.pricing_keys import FIXED_SOLVER_INPUTS
from pricing_demo.domain.tipping_prices import BEST_OTHERS, TIPPING_PRICE_RULE
from pricing_demo.infrastructure.fakes.tipping_prices import FakeTippingPrices

# The committed instance the package writes for the tiny city (`characterisation/rig.py`).
INSTANCE = (
    Path(__file__).resolve().parents[1]
    / "unit/infrastructure/pricing_model/fixtures/Instance_1.json"
)
# The tiny instance's offered bike options: two for the pair 1 → 0, one for 0 → 1.
OFFERED = [("1", "0", "a1b"), ("1", "0", "a2b"), ("0", "1", "a3b")]
DEP_COST = float(FIXED_SOLVER_INPUTS["dep_cost"])  # type: ignore[arg-type]


@dataclass
class Rig:
    port: TippingPrices
    folder: Path

    def compute(
        self,
        offered: list[tuple[str, str, str]] | None = None,
        pt_fare_chf: float = 2.0,
        car_parking_fee_chf: float = 2.8,
        stop: threading.Event | None = None,
        pt_fare_intermodal_chf: float | None = None,
    ) -> TippingPriceOutcome:
        return self.port.compute(
            TippingPriceRequest(
                "run-1",
                self.folder,
                OFFERED if offered is None else offered,
                pt_fare_chf,
                car_parking_fee_chf,
                DEP_COST,
                pt_fare_intermodal_chf,
            ),
            stop or threading.Event(),
        )


def working_dir(tmp_path: Path) -> Path:
    folder = tmp_path / "w"
    folder.mkdir()
    shutil.copyfile(INSTANCE, folder / "Instance_1.json")
    return folder


def package_rig(tmp_path: Path) -> Rig:
    from pricing_demo.infrastructure.pricing_model.stage_child import StageChild
    from pricing_demo.infrastructure.pricing_model.tipping_prices import PackageTippingPrices

    return Rig(PackageTippingPrices(StageChild()), working_dir(tmp_path))


@pytest.fixture(
    params=[
        pytest.param("fake", id="fake"),
        pytest.param("package", id="package", marks=pytest.mark.characterisation),
    ]
)
def rig(request: pytest.FixtureRequest, tmp_path: Path) -> Rig:
    if request.param == "fake":
        return Rig(FakeTippingPrices(), working_dir(tmp_path))
    return package_rig(tmp_path)


def computed(rig: Rig, **changes: float) -> TippingPriceOutcome:
    outcome = rig.compute(**changes)  # type: ignore[arg-type]
    assert outcome.failure_code is None, outcome.failure_reason
    assert not outcome.stopped
    return outcome


def test_one_row_per_offered_option_in_order_under_the_rule(rig: Rig) -> None:
    outcome = computed(rig)

    assert [(p.origin_hub, p.destination_hub, p.arc_id) for p in outcome.prices] == OFFERED
    assert {p.rule_id for p in outcome.prices} == {TIPPING_PRICE_RULE}


def test_the_same_request_gives_the_same_prices(rig: Rig) -> None:
    assert computed(rig).prices == computed(rig).prices


def test_nothing_offered_gives_nothing_and_runs_nothing(rig: Rig) -> None:
    outcome = rig.compute(offered=[])

    assert outcome == TippingPriceOutcome()
    assert sorted(path.name for path in rig.folder.iterdir()) == ["Instance_1.json"]


def test_each_best_other_is_a_known_option_or_none(rig: Rig) -> None:
    for price in computed(rig).prices:
        assert price.best_other is None or price.best_other in BEST_OTHERS
        assert price.tipping_price_chf is None or isinstance(price.tipping_price_chf, float)


def test_a_stop_set_before_the_start_stops_without_prices(rig: Rig) -> None:
    stop = threading.Event()
    stop.set()

    outcome = rig.compute(stop=stop)

    assert outcome.stopped is True
    assert outcome.prices == ()


def test_the_fake_moves_with_the_days_fares(tmp_path: Path) -> None:
    rig = Rig(FakeTippingPrices(), working_dir(tmp_path))

    at_default = computed(rig).prices
    at_five = computed(rig, car_parking_fee_chf=5.0).prices
    other_fare = computed(rig, pt_fare_chf=3.0).prices

    assert at_default != at_five
    assert at_default != other_fare
    assert [p.best_other for p in at_default] == [p.best_other for p in at_five]


def test_a_set_integrated_fare_moves_the_tipping_prices(rig: Rig) -> None:
    """Story p5-1: the integrated fare reaches the computation (the fake's shift, the package's
    `pt_price_intermodal`), and a null one is the request without it."""
    plain = computed(rig).prices
    with_fare = computed(rig, pt_fare_intermodal_chf=1.0).prices

    assert [(p.origin_hub, p.destination_hub, p.arc_id) for p in with_fare] == OFFERED
    assert [p.tipping_price_chf for p in with_fare] != [p.tipping_price_chf for p in plain]
    assert rig.compute(pt_fare_intermodal_chf=None).prices == plain


@pytest.mark.characterisation
def test_real(tmp_path: Path) -> None:
    """The real half on the tiny instance at the default fares (CHF 2.0, parking CHF 2.8): the
    public-transport option is the cheaper to beat on every arc."""
    outcome = computed(package_rig(tmp_path))

    assert [
        (p.arc_id, round(p.tipping_price_chf or 0.0, 6), p.best_other) for p in outcome.prices
    ] == [
        ("a1b", 0.072569, "pt_only"),
        ("a2b", 0.145138, "pt_only"),
        ("a3b", 0.145138, "pt_only"),
    ]
