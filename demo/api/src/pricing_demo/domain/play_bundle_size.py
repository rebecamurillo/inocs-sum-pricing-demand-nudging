"""The size of an exported Play bundle, told to the person who exported it.

Each file is measured as written and as the site serves it (gzip level 6, `web/nginx.conf`).
The report never refuses a bundle: it lists what a visitor downloads (the first paint reads
`manifest.json`, `city.json` and `days.json`; a day file, `geometry.json` and `pairs.json` come
later) and warns before a bundle that could not be published is committed. Pure: no I/O.
"""

import gzip
from collections.abc import Mapping
from dataclasses import dataclass

GZIP_LEVEL = 6
FIRST_PAINT = ("manifest.json", "city.json", "days.json")
DAY_FILE_PREFIX = "day-"
# GitHub refuses a file over 100 MB and a Pages site over 1 GB: the warnings come well before.
TOTAL_WARNING_BYTES = 100_000_000
FILE_WARNING_BYTES = 50_000_000


@dataclass(frozen=True)
class FileSize:
    raw: int
    gzip: int


def file_size(data: bytes) -> FileSize:
    return FileSize(len(data), len(gzip.compress(data, compresslevel=GZIP_LEVEL, mtime=0)))


def _count(value: int) -> str:
    return f"{value:,}"


def _file_line(name: str, sizes: Mapping[str, FileSize]) -> str:
    found = sizes.get(name)
    if found is None:
        return f"  {name}: absent"
    return f"  {name}: {_count(found.raw)} raw, {_count(found.gzip)} gzip"


def size_report_lines(bundle_id: str, sizes: Mapping[str, FileSize]) -> list[str]:
    """The report of a bundle's files by name: the count, the totals, the first paint, the
    largest day file as written, `geometry.json` and `pairs.json`; then one warning when the
    total is over `TOTAL_WARNING_BYTES` and one per file over `FILE_WARNING_BYTES`, by name."""
    total_raw = sum(item.raw for item in sizes.values())
    total_gzip = sum(item.gzip for item in sizes.values())
    first_paint = sum(sizes[name].gzip for name in FIRST_PAINT if name in sizes)
    day_files = sorted(
        (name for name in sizes if name.startswith(DAY_FILE_PREFIX)),
        key=lambda name: (-sizes[name].raw, name),
    )
    if day_files:
        largest = sizes[day_files[0]]
        day_line = (
            f"  largest day file ({day_files[0]}): {_count(largest.raw)} raw, "
            f"{_count(largest.gzip)} gzip"
        )
    else:
        day_line = "  largest day file: none"
    lines = [
        f"Size of the bundle {bundle_id} (gzip: level {GZIP_LEVEL}, as the site serves it):",
        f"  files: {len(sizes)}",
        f"  total: {_count(total_raw)} bytes raw, {_count(total_gzip)} gzip",
        f"  first paint ({' + '.join(FIRST_PAINT)}): {_count(first_paint)} gzip",
        day_line,
        _file_line("geometry.json", sizes),
        _file_line("pairs.json", sizes),
    ]
    if total_raw > TOTAL_WARNING_BYTES:
        lines.append(
            f"Warning: the bundle is {_count(total_raw)} bytes raw, over 100 MB. GitHub refuses "
            "a file over 100 MB and a Pages site over 1 GB."
        )
    lines.extend(
        f"Warning: {name} is {_count(sizes[name].raw)} bytes raw, over 50 MB. GitHub refuses a "
        "file over 100 MB."
        for name in sorted(sizes)
        if sizes[name].raw > FILE_WARNING_BYTES
    )
    return lines
