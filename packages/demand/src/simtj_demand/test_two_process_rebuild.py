"""Two-process rebuild test (task 14.4, requirements 2.1 and 2.6).

Two separate Python processes run ``build-local`` from the committed fixture inputs into two
temporary directories, with the real ``od2trips`` and ``duarouter`` (no fakes). Every artifact
checksum must be equal across the two processes. The demand is synthetic.
"""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

import pytest

from simtj_demand.cli import (
    DEFAULT_FIXTURE_DIR,
    DEFAULT_NETWORK_DIR,
    DEFAULT_ZONE_SET_DIR,
    DEMAND_FILES,
    REPO_ROOT,
    fixture_request,
)
from simtj_demand.manifest import sha256_checksum

pytestmark = pytest.mark.sumo

_TIMEOUT_SECONDS = 300


def _build(request: Path, out: Path, demand_id: str, created_at: str, correlation: str) -> dict:
    completed = subprocess.run(  # noqa: S603 - fixed argv, no shell
        [
            sys.executable,
            "-m",
            "simtj_demand.cli",
            "build-local",
            "--request",
            str(request),
            "--network",
            str(DEFAULT_NETWORK_DIR),
            "--zone-set",
            str(DEFAULT_ZONE_SET_DIR),
            "--out",
            str(out),
            "--demand-revision-id",
            demand_id,
            "--created-at",
            created_at,
            "--correlation-id",
            correlation,
        ],
        cwd=REPO_ROOT,
        capture_output=True,
        text=True,
        timeout=_TIMEOUT_SECONDS,
        check=False,
    )
    assert completed.returncode == 0, completed.stderr.splitlines()[-1:]
    return json.loads(completed.stdout.splitlines()[-1])


def test_two_processes_build_identical_artifacts(tmp_path: Path) -> None:
    request_bytes, demand_id, created_at, correlation = fixture_request(DEFAULT_FIXTURE_DIR)
    request = tmp_path / "request.json"
    request.write_bytes(request_bytes)

    first = _build(request, tmp_path / "a", demand_id, created_at, correlation)
    second = _build(request, tmp_path / "b", demand_id, created_at, correlation)

    for result in (first, second):
        assert result["synthetic"] is True
        assert result["dataLabel"] == "SYNTHETIC_DEMAND"
        assert set(result["checksums"]) == set(DEMAND_FILES)
    assert first["checksums"] == second["checksums"]
    for name in DEMAND_FILES:
        a = (tmp_path / "a" / name).read_bytes()
        b = (tmp_path / "b" / name).read_bytes()
        assert sha256_checksum(a) == sha256_checksum(b) == first["checksums"][name], name
