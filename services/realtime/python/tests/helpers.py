"""Shared builders for the realtime Python tests (not collected by pytest)."""

from pathlib import Path
from typing import Any

from simtj_contracts.validation import load_json

REPO = Path(__file__).resolve().parents[4]
CONTRACT_FIXTURES = REPO / "packages" / "contracts" / "fixtures"


def load_fixture(*parts: str) -> Any:
    return load_json((CONTRACT_FIXTURES.joinpath(*parts)).read_bytes())


def valid_run_event_fixtures() -> list[dict[str, Any]]:
    folder = CONTRACT_FIXTURES / "valid" / "run-event" / "1.0.0"
    return [load_json(p.read_bytes()) for p in sorted(folder.glob("*.json"))]


def foreign_documents() -> list[dict[str, Any]]:
    """Valid TrajectoryChunk, ResultManifest and RunMetrics documents: never publishable."""
    docs: list[dict[str, Any]] = []
    for name in ("trajectory-chunk", "result-manifest", "run-metrics"):
        folder = CONTRACT_FIXTURES / "valid" / name / "1.0.0"
        docs.extend(load_json(p.read_bytes()) for p in sorted(folder.glob("*.json")))
    return docs
