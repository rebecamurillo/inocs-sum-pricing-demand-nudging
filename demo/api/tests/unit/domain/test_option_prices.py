from pricing_demo.domain.option_prices import option_price, option_travel_time_s


def test_pt_bike_is_legs_times_bike_price_plus_fare() -> None:
    assert option_price("pt_bike", 1, 2.0, 3.0, 0.0, 0.0) == 5.0


def test_two_leg_pt_bike_pays_the_bike_price_twice() -> None:
    assert option_price("pt_bike", 2, 2.0, 3.0, 0.0, 0.0) == 7.0


def test_flat_case_is_legs_times_flat_price_plus_fare() -> None:
    assert option_price("pt_bike", 2, 1.5, 2.5, 0.0, 0.0) == 5.5


def test_pt_only_is_the_fare() -> None:
    assert option_price("pt_only", 0, 9.0, 3.0, 8.0, 7.0) == 3.0


def test_car_is_cost_plus_parking_fee() -> None:
    assert option_price("car", 0, 9.0, 3.0, 8.0, 4.0) == 12.0


def test_car_travel_time_adds_transfer_and_the_parking_search() -> None:
    assert option_travel_time_s("car", 100, 0, 10) == 700


def test_pt_travel_time_adds_transfer_and_ignores_parking() -> None:
    assert option_travel_time_s("pt_only", 100, 50, 10) == 150
    assert option_travel_time_s("pt_bike", 100, 50, None) == 150


def test_pt_bike_pays_the_integrated_fare_when_it_is_set() -> None:
    assert option_price("pt_bike", 1, 2.0, 3.0, 0.0, 0.0, pt_fare_intermodal_chf=1.5) == 3.5
    assert option_price("pt_bike", 2, 2.0, 3.0, 0.0, 0.0, pt_fare_intermodal_chf=1.5) == 5.5


def test_pt_alone_keeps_the_fare_when_the_integrated_fare_is_set() -> None:
    assert option_price("pt_only", 0, 9.0, 3.0, 8.0, 7.0, pt_fare_intermodal_chf=1.5) == 3.0
    assert option_price("car", 0, 9.0, 3.0, 8.0, 4.0, pt_fare_intermodal_chf=1.5) == 12.0


def test_a_null_integrated_fare_charges_the_fare() -> None:
    assert option_price("pt_bike", 1, 2.0, 3.0, 0.0, 0.0, pt_fare_intermodal_chf=None) == 5.0
