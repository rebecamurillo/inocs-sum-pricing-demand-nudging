from pathlib import Path

from pricing_demo.infrastructure.fakes.city_preparation import hub_pairs


class FakeCandidatePairs:
    """The fake city's pairs: exactly the pairs its routes step answers (`hub_pairs()`), so a
    fake build's constants cover every pair a fake slot routes, whatever the distance."""

    def pairs(self, hubs_input_key: str, min_distance_m: float) -> list[tuple[str, str]]:
        return list(hub_pairs())

    def pairs_in(self, hubs_folder: Path, min_distance_m: float) -> list[tuple[str, str]]:
        return list(hub_pairs())
