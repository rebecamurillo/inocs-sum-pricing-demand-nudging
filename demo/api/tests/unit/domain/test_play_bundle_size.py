"""The size report of an exported Play bundle: what the files weigh as written and as served
(gzip level 6), and the warnings before a bundle too large to publish is committed."""

import gzip

from pricing_demo.domain.play_bundle_size import (
    FILE_WARNING_BYTES,
    TOTAL_WARNING_BYTES,
    FileSize,
    file_size,
    size_report_lines,
)

SIZES = {
    "manifest.json": FileSize(58_270, 3_097),
    "city.json": FileSize(3_932, 713),
    "days.json": FileSize(1_191_551, 27_528),
    "pairs.json": FileSize(1_724_663, 16_777),
    "geometry.json": FileSize(75_244, 3_373),
    "who-pays.json": FileSize(78_946, 1_219),
    "day-flat.json": FileSize(198_884, 4_505),
    "day-model-default.json": FileSize(182_965, 4_100),
    # Larger once served, smaller as written: the largest day file is the largest as written.
    "day-d1-0.json": FileSize(100_000, 9_000),
}


def test_a_file_is_measured_as_written_and_at_gzip_level_6() -> None:
    data = b'{"days":{}}' * 500

    assert file_size(data) == FileSize(len(data), len(gzip.compress(data, 6, mtime=0)))
    assert file_size(b"") == FileSize(0, len(gzip.compress(b"", 6, mtime=0)))


def test_the_report_lists_what_a_visitor_downloads() -> None:
    assert size_report_lines("working-day-0123456789ab", SIZES) == [
        "Size of the bundle working-day-0123456789ab (gzip: level 6, as the site serves it):",
        "  files: 9",
        "  total: 3,614,455 bytes raw, 70,312 gzip",
        "  first paint (manifest.json + city.json + days.json): 31,338 gzip",
        "  largest day file (day-flat.json): 198,884 raw, 4,505 gzip",
        "  geometry.json: 75,244 raw, 3,373 gzip",
        "  pairs.json: 1,724,663 raw, 16,777 gzip",
    ]


def test_a_file_the_bundle_lacks_is_said_absent() -> None:
    lines = size_report_lines("b", {"manifest.json": FileSize(10, 30)})

    assert lines == [
        "Size of the bundle b (gzip: level 6, as the site serves it):",
        "  files: 1",
        "  total: 10 bytes raw, 30 gzip",
        "  first paint (manifest.json + city.json + days.json): 30 gzip",
        "  largest day file: none",
        "  geometry.json: absent",
        "  pairs.json: absent",
    ]


def test_a_total_over_100_mb_and_a_file_over_50_mb_are_warned_of() -> None:
    assert (TOTAL_WARNING_BYTES, FILE_WARNING_BYTES) == (100_000_000, 50_000_000)
    at_the_limits = {
        "geometry.json": FileSize(50_000_000, 9),
        "day-a.json": FileSize(50_000_000, 9),
    }
    assert len(size_report_lines("b", at_the_limits)) == 7

    large = {
        "geometry.json": FileSize(50_000_001, 9),
        "day-a.json": FileSize(30_000_000, 9),
        "day-b.json": FileSize(60_000_000, 9),
    }

    assert size_report_lines("b", large)[7:] == [
        "Warning: the bundle is 140,000,001 bytes raw, over 100 MB. GitHub refuses a file over "
        "100 MB and a Pages site over 1 GB.",
        "Warning: day-b.json is 60,000,000 bytes raw, over 50 MB. GitHub refuses a file over "
        "100 MB.",
        "Warning: geometry.json is 50,000,001 bytes raw, over 50 MB. GitHub refuses a file over "
        "100 MB.",
    ]
