"""`runs.json`: what one `play-data` call stored, written for the export to read (p2-2)."""

import json
from pathlib import Path

from pricing_demo.domain.play_data import PlayDataReport

RUNS_REPORT = "runs.json"


def write_runs_report(out_dir: Path, report: PlayDataReport) -> Path:
    """Write `{out_dir}/{set}/runs.json` (folders created) and return its path."""
    folder = out_dir / report.set_id
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / RUNS_REPORT
    path.write_text(json.dumps(report.as_json(), indent=2, sort_keys=True) + "\n", encoding="utf-8")
    return path
