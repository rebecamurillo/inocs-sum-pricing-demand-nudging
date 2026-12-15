"""No text the API can send names a fixed period or a removed wording (FR-6, AC-2, AC-10, F-60).

Every string constant and f-string part of every module under `pricing_demo/` is searched,
docstrings excepted; merged migrations are never edited, so their folder is not read.
"""

import ast
import re
from pathlib import Path

import pricing_demo

SOURCE = Path(pricing_demo.__file__).parent
MIGRATIONS = Path("infrastructure") / "persistence" / "migrations"

REMOVED = (
    "Monday 08:00–09:00",  # noqa: RUF001  # the en dash of the removed product text
    "08:00–09:00",  # noqa: RUF001
    "1 period",
    "at 09:00 · at 08:00",
    "Bikes at 08:00",
    "each starting with the bikes the period before left at the stations",
    "NEXT VERSION",
    "every hour the version has priced",
    "peak",
    "rush hour",
    "demand curve",
    "for the period",
    "arrive by",
)
PATTERNS = [
    (text, re.compile(rf"(?<!\w){re.escape(text)}(?!\w)", re.IGNORECASE)) for text in REMOVED
]


def docstrings(tree: ast.Module) -> set[int]:
    """The ids of the docstring constants: the first statement of a module, class or function
    when it is a string expression."""
    found: set[int] = set()
    for node in ast.walk(tree):
        if not isinstance(node, (ast.Module, ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef)):
            continue
        first = node.body[0] if node.body else None
        if (
            isinstance(first, ast.Expr)
            and isinstance(first.value, ast.Constant)
            and isinstance(first.value.value, str)
        ):
            found.add(id(first.value))
    return found


def texts(source: str) -> list[str]:
    """Every string constant of the module, the constant parts of f-strings included (they are
    `Constant` nodes inside `JoinedStr`), docstrings excepted."""
    tree = ast.parse(source)
    skipped = docstrings(tree)
    return [
        node.value
        for node in ast.walk(tree)
        if isinstance(node, ast.Constant)
        and isinstance(node.value, str)
        and id(node) not in skipped
    ]


def found_in(source: str) -> list[str]:
    return [text for item in texts(source) for text, pattern in PATTERNS if pattern.search(item)]


def modules(root: Path) -> list[Path]:
    return [
        path
        for path in sorted(root.rglob("*.py"))
        if MIGRATIONS not in path.relative_to(root).parents
    ]


def test_no_api_module_holds_a_removed_wording() -> None:
    read = modules(SOURCE)

    assert len(read) >= 150
    assert Path("domain") / "city_instances.py" in [path.relative_to(SOURCE) for path in read]
    found = [
        f"{path.relative_to(SOURCE)}: {text!r}"
        for path in read
        for text in found_in(path.read_text(encoding="utf-8"))
    ]
    assert found == []


def test_a_removed_wording_in_a_literal_or_an_f_string_is_found_and_in_a_docstring_is_not() -> None:
    sample = '''
"""Module: 1 period, the peak."""


class Brief:
    """The routes arrive by 09:00."""


def brief(time: str) -> str:
    """For the period."""
    label = "Shown at Peak hours"
    return f"routes that arrive by {time}" + label
'''

    assert found_in(sample) == ["peak", "arrive by"]
    assert found_in('def f() -> str:\n    x = 1\n    return "1 period"\n') == ["1 period"]
    # Bounded by non-word characters: an identifier-like string is not a match.
    assert found_in('KEY = "peak_rss_bytes"\n') == []


def test_the_migrations_folder_is_not_read(tmp_path: Path) -> None:
    (tmp_path / "infrastructure" / "persistence" / "migrations").mkdir(parents=True)
    (tmp_path / "domain").mkdir()
    kept = tmp_path / "domain" / "a.py"
    kept.write_text("", encoding="utf-8")
    (tmp_path / "infrastructure" / "persistence" / "migrations" / "m.py").write_text(
        "", encoding="utf-8"
    )

    assert modules(tmp_path) == [kept]
