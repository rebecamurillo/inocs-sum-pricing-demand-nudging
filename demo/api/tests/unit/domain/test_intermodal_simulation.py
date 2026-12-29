"""The integrated bike + public transport fare in the traveller simulation (story p5-1)."""

from pricing_demo.domain.pricing_keys import simulation_key
from pricing_demo.domain.traveller_simulation import (
    BalancedScore,
    FlatPrice,
    ModelPrices,
    SimulationInstance,
    SimulationOption,
    SimulationOutputs,
    SimulationPair,
)

RULE = BalancedScore()
FARE = 2.0
INTERMODAL = 0.5
PARKING = 1.0
BIKE_PRICE = 1.0

# A small city: A -> B offers PT alone, a one-leg bike + PT trip and a car; C -> D a two-leg
# bike + PT trip and PT alone, the bike trip the faster.
CITY = SimulationInstance(
    pairs=(SimulationPair("A", "B", 3), SimulationPair("C", "D", 2)),
    options=(
        SimulationOption("ab-pt", "A", "B", "pt_only", 1000, 0),
        SimulationOption("ab-bike", "A", "B", "pt_bike", 600, 0, 1),
        SimulationOption("ab-car", "A", "B", "car", 1200, 0, 0, 1.5, 0.0),
        SimulationOption("cd-pt", "C", "D", "pt_only", 1500, 0),
        SimulationOption("cd-bike", "C", "D", "pt_bike", 700, 0, 2),
        SimulationOption("cd-car", "C", "D", "car", 2000, 0, 0, 8.0, 0.0),
    ),
    stations=(),
    deltas=(),
)


def flat(intermodal: float | None) -> FlatPrice:
    return FlatPrice(BIKE_PRICE, FARE, PARKING, pt_fare_intermodal_chf=intermodal)


def model(intermodal: float | None) -> ModelPrices:
    prices = {"ab-bike": BIKE_PRICE, "cd-bike": BIKE_PRICE}
    return ModelPrices(prices, FARE, PARKING, pt_fare_intermodal_chf=intermodal)


def paid(outputs: SimulationOutputs) -> dict[str, tuple[int, float]]:
    return {item.arc_id: (item.travellers, item.price_paid_chf) for item in outputs.options}


def key(scheme: str, intermodal: float | None) -> str:
    flat_scheme = scheme == "flat"
    return simulation_key(
        "i" * 64,
        RULE.rule_id,
        RULE.rule_version,
        RULE.parameters,
        scheme,
        None if flat_scheme else "s" * 64,
        "per_ride" if flat_scheme else None,
        BIKE_PRICE if flat_scheme else None,
        FARE,
        PARKING,
        pt_fare_intermodal_chf=intermodal,
    )


def test_flat_and_model_simulations_with_goal() -> None:
    for scheme, build in (("flat", flat), ("model_prices", model)):
        without = RULE.simulate(CITY, build(None))
        with_goal = RULE.simulate(CITY, build(INTERMODAL))

        # Null: the bike + PT trip pays bike legs x price + the PT fare; A -> B picks PT alone.
        assert paid(without) == {"ab-pt": (3, FARE), "cd-bike": (2, 2 * BIKE_PRICE + FARE)}
        # Set: the bike + PT trip pays bike legs x price + the integrated fare, PT alone the
        # PT fare; A -> B now rides.
        assert paid(with_goal) == {
            "ab-bike": (3, BIKE_PRICE + INTERMODAL),
            "cd-bike": (2, 2 * BIKE_PRICE + INTERMODAL),
        }
        assert without.bike_rides == 4
        assert with_goal.bike_rides == 7
        assert without.bike_revenue_chf == 4 * BIKE_PRICE
        assert with_goal.bike_revenue_chf == 7 * BIKE_PRICE
        assert key(scheme, INTERMODAL) != key(scheme, None)


def test_pt_alone_pays_the_pt_fare_with_the_goal_set() -> None:
    city = SimulationInstance(
        (SimulationPair("A", "B", 1),),
        (SimulationOption("ab-pt", "A", "B", "pt_only", 1000, 0),),
        (),
        (),
    )

    assert paid(RULE.simulate(city, flat(INTERMODAL))) == {"ab-pt": (1, FARE)}
