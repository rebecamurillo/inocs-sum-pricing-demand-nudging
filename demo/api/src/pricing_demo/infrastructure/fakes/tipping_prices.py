"""The fake `TippingPrices`: deterministic tipping prices with no package behind them
(ARCHITECTURE.md § 11.1). Each offered option's value comes from the sha256 of its key, between
CHF -1 and 3, moved by the slot's fares (the integrated fare too, when set) so that a fare
change changes it; its best other option
from one more hex digit of the same hash. It writes nothing."""

import hashlib

from pricing_demo.application.ports.step_executor import StopSignal
from pricing_demo.application.ports.tipping_prices import (
    TippingPriceOutcome,
    TippingPriceRequest,
)
from pricing_demo.domain.tipping_prices import BestOther, TippingPrice


class FakeTippingPrices:
    def compute(self, request: TippingPriceRequest, stop: StopSignal) -> TippingPriceOutcome:
        if not request.offered:
            return TippingPriceOutcome()
        if stop.is_set():
            return TippingPriceOutcome(stopped=True)
        shift = (float(request.car_parking_fee_chf) - float(request.pt_fare_chf)) / 10
        if request.pt_fare_intermodal_chf is not None:
            # A bike + PT trip under the integrated fare: cheaper fare, higher tipping price.
            shift += (float(request.pt_fare_chf) - float(request.pt_fare_intermodal_chf)) / 10
        prices = []
        for origin, destination, arc_id in request.offered:
            digest = hashlib.sha256(f"{origin}_{destination}_{arc_id}".encode()).hexdigest()
            value = round(int(digest[:8], 16) / 0xFFFFFFFF * 4 - 1 + shift, 6)
            best: BestOther = "pt_only" if int(digest[8], 16) % 2 == 0 else "car"
            prices.append(TippingPrice(origin, destination, arc_id, value, best))
        return TippingPriceOutcome(prices=tuple(prices))
