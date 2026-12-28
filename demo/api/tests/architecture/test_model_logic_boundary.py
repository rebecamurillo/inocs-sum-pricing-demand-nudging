"""Model logic is not re-implemented in the demonstrator (AGENTS.md rule 2, story p1-4 AC3 and
AC8): the utility terms of the package's `compute_p_off` and the solver's choice-model
coefficient names appear in `src/` only inside the pricing-model adapter, plus the two listed
copies of the names: the provenance tuple `CHOICE_COEFFICIENT_NAMES` of
`domain/package_fingerprint.py` and the fake fingerprint."""

import ast
import re
from pathlib import Path

SOURCE = Path(__file__).resolve().parents[2] / "src" / "pricing_demo"
ADAPTER = SOURCE / "infrastructure" / "pricing_model"
FAKE_FINGERPRINT = SOURCE / "infrastructure" / "fakes" / "package_fingerprints.py"
FINGERPRINT_DOMAIN = SOURCE / "domain" / "package_fingerprint.py"
ALLOWED_TUPLE = "CHOICE_COEFFICIENT_NAMES"

COEFFICIENTS = (
    "ASC_PT",
    "ASC_BIKE",
    "ASC_CAR",
    "BETA_Cost_BIKE",
    "BETA_Time_BIKE",
    "BETA_TR_BIKE",
    "BETA_Cost_PT",
    "BETA_Time_PT",
    "BETA_TR_PT",
    "BETA_Cost_Car",
    "BETA_Cost_park",
    "BETA_Time_Car",
)
UTILITY_TERMS = ("V_car", "V_pt", "C_a1", "p_needed", "best_comp", "compute_p_off")
PATTERN = re.compile(r"\b(" + "|".join(map(re.escape, COEFFICIENTS + UTILITY_TERMS)) + r")\b")


def strip_assignment(source: str, name: str) -> str:
    """`source` with the module-level assignment of `name` blanked out (lines kept, so line
    numbers still point at the file)."""
    lines = source.splitlines()
    for node in ast.parse(source).body:
        targets = node.targets if isinstance(node, ast.Assign) else []
        if any(isinstance(target, ast.Name) and target.id == name for target in targets):
            assert node.end_lineno is not None
            for index in range(node.lineno - 1, node.end_lineno):
                lines[index] = ""
    return "\n".join(lines)


def findings(source: str, label: str) -> list[str]:
    return [
        f"{label}:{number}: {match.group(1)}"
        for number, line in enumerate(source.splitlines(), start=1)
        for match in PATTERN.finditer(line)
    ]


def scanned_files() -> list[Path]:
    return sorted(
        path
        for path in SOURCE.rglob("*.py")
        if "__pycache__" not in path.parts
        and not path.is_relative_to(ADAPTER)
        and path != FAKE_FINGERPRINT
    )


def test_no_utility_outside_adapter() -> None:
    found: list[str] = []
    for path in scanned_files():
        source = path.read_text(encoding="utf-8")
        if path == FINGERPRINT_DOMAIN:
            source = strip_assignment(source, ALLOWED_TUPLE)
        found += findings(source, str(path.relative_to(SOURCE)))

    assert found == []


def test_the_scan_sees_the_files_and_flags_a_utility_term() -> None:
    assert FINGERPRINT_DOMAIN in scanned_files()
    assert not any(path.is_relative_to(ADAPTER) for path in scanned_files())

    assert findings("cost = BETA_Cost_PT * fare\n", "synthetic.py") == [
        "synthetic.py:1: BETA_Cost_PT"
    ]
    assert findings("OTHER = 1\nx = p_needed\n", "synthetic.py") == ["synthetic.py:2: p_needed"]


def test_only_the_named_tuple_is_allowed_in_the_fingerprint_domain() -> None:
    source = 'CHOICE_COEFFICIENT_NAMES = (\n    "ASC_PT",\n)\nOTHER = ("ASC_CAR",)\n'

    assert findings(strip_assignment(source, ALLOWED_TUPLE), "f.py") == ["f.py:4: ASC_CAR"]
