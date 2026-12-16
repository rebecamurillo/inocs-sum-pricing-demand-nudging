"""Reads what the package's optimizer accepts and what `compute_p_off` answers, in the
interpreter that runs this file: the characterisation tests start it as a subprocess so that the
pytest process never imports the package.

Usage: `optimizer_probe.py <Instance_1.json>`. Prints one JSON object on stdout: the parameter
names of `optimizer.solve` and of the inner solver function, the defaults of the inner
function's and of `compute_p_off`'s options, the fields of `OptimizerParams`, and the price caps
`compute_p_off` gives the instance with `P_up=0` (so that `global_p_off` is a cap of the
instance), once in the instance's order and once with the pairs and each pair's options reversed.
"""

import dataclasses
import inspect
import json
import sys


def main(argv: list[str]) -> int:
    from sum_nsm_dynamic_pricing import optimizer
    from sum_nsm_dynamic_pricing.config import OptimizerParams

    inner = inspect.signature(
        optimizer.solve_bilevel_model__margarita_choice_params_pertrip_surge_curation_poff
    ).parameters
    p_off_parameters = inspect.signature(optimizer.compute_p_off).parameters
    parsed = optimizer.parse_json_instance(argv[0])
    caps = optimizer.compute_p_off(parsed, P_bar=0.0, P_up=0.0, tol=0.2)
    # The same instance read in the other order: only the place of each option in the loop moves.
    reversed_order = {
        **parsed,
        "OD_pairs": list(reversed(parsed["OD_pairs"])),
        "arcs_pt_bike": {key: list(reversed(arcs)) for key, arcs in parsed["arcs_pt_bike"].items()},
    }
    caps_reversed = optimizer.compute_p_off(reversed_order, P_bar=0.0, P_up=0.0, tol=0.2)
    sys.stdout.write(
        json.dumps(
            {
                "solve_parameters": list(inspect.signature(optimizer.solve).parameters),
                "inner_parameters": list(inner),
                "inner_defaults": {
                    name: inner[name].default for name in ("cut_dominated", "pt_price_intermodal")
                },
                "p_off_defaults": {
                    "pt_price_intermodal": p_off_parameters["pt_price_intermodal"].default
                },
                "optimizer_params_fields": [
                    item.name for item in dataclasses.fields(OptimizerParams)
                ],
                # In the order of the loop: the pairs of the instance, then each pair's options.
                "p_off": [[str(arc), value] for (_, _, arc), value in caps["p_off"].items()],
                "global_p_off": caps["global_p_off"],
                "p_off_reversed": [
                    [str(arc), value] for (_, _, arc), value in caps_reversed["p_off"].items()
                ],
                "global_p_off_reversed": caps_reversed["global_p_off"],
            }
        )
    )
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
