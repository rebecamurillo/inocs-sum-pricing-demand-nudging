"""The Play bundle's JSON: parse, dump and schema, from the one definition in
`domain/play_bundle.py`.

Pydantic validates and schemas the domain's standard-library dataclasses natively, so the domain
stays free of it and there is still one definition. `make contract` runs
`python -m pricing_demo.infrastructure.play_bundle.schema <schema.json> <wrapper.json>`: the
first file is `contracts/play-bundle.schema.json`, the second a minimal OpenAPI document holding
the same definitions, which `openapi-typescript` turns into the web's types.
"""

import json
import sys
from pathlib import Path
from typing import Any

from pydantic import TypeAdapter, ValidationError

from pricing_demo.domain.play_bundle import DOCUMENTS, PlayBundleRefused

_ADAPTERS: dict[str, TypeAdapter[Any]] = {
    name: TypeAdapter(root) for name, root in DOCUMENTS.items()
}
TITLE = "Play bundle"
JSON_SCHEMA_DIALECT = "https://json-schema.org/draft/2020-12/schema"


def parse_document(kind: str, text: str) -> Any:
    """The value of one bundle document; `kind` is a file name of `DOCUMENTS`. A document that
    does not match its shape is refused with `PlayBundleRefused` naming the file and the place."""
    try:
        return _ADAPTERS[kind].validate_json(text)
    except ValidationError as error:
        first = error.errors()[0]
        field = ".".join(str(part) for part in first["loc"]) or "(document)"
        raise PlayBundleRefused(kind, field, first.get("input"), first["msg"]) from error


def dump_document(value: object) -> str:
    """Compact JSON with sorted keys; `None` is written as `null`, so a document parses back
    to the value it came from. NaN and infinity are refused: they are not JSON."""
    plain = TypeAdapter(type(value)).dump_python(value, mode="json")
    try:
        return json.dumps(
            plain, sort_keys=True, separators=(",", ":"), ensure_ascii=False, allow_nan=False
        )
    except ValueError as error:
        raise PlayBundleRefused(
            type(value).__name__, "(document)", None, "a number is NaN or infinite"
        ) from error


def _definitions(ref_template: str) -> tuple[dict[str, Any], dict[str, Any]]:
    """Every dataclass's schema by name, and the reference of each document's root."""
    keys, top = TypeAdapter.json_schemas(
        [(name, "validation", adapter) for name, adapter in _ADAPTERS.items()],
        ref_template=ref_template,
    )
    roots = {name: keys[(name, "validation")] for name in _ADAPTERS}
    return dict(top.get("$defs", {})), roots


def render_schema() -> str:
    definitions, roots = _definitions("#/$defs/{model}")
    document = {
        "$schema": JSON_SCHEMA_DIALECT,
        "title": TITLE,
        "description": (
            "Every file of a Play bundle and index.json, generated from "
            "api/src/pricing_demo/domain/play_bundle.py by 'make contract'. "
            "x-documents names the root of each file; day.json is the shape of day-{id}.json."
        ),
        "$defs": definitions,
        "anyOf": [roots[name] for name in sorted(roots)],
        "x-documents": roots,
    }
    return json.dumps(document, indent=2, sort_keys=True) + "\n"


def render_openapi_wrapper() -> str:
    definitions, _ = _definitions("#/components/schemas/{model}")
    document = {
        "openapi": "3.1.0",
        "info": {"title": TITLE, "version": "1"},
        "paths": {},
        "components": {"schemas": definitions},
    }
    return json.dumps(document, indent=2, sort_keys=True) + "\n"


def main(arguments: list[str]) -> int:
    if len(arguments) != 2:
        print(
            "usage: python -m pricing_demo.infrastructure.play_bundle.schema"
            " <schema.json> <wrapper.json>",
            file=sys.stderr,
        )
        return 2
    Path(arguments[0]).write_text(render_schema(), encoding="utf-8")
    Path(arguments[1]).write_text(render_openapi_wrapper(), encoding="utf-8")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
