"""Fixture rebuild test (task 14.3, requirements 8.5 and 8.6).

Runs ``rebuild-fixture --check`` with the real ``od2trips`` and ``duarouter`` from the pinned
``eclipse-sumo`` wheel against the committed Zona Río network and zone set. Nothing is faked.
Checksums only hold between builds on the same architecture and SUMO version (R-B, R-C).
"""

from __future__ import annotations

import io
import shutil
from pathlib import Path

import pytest

from simtj_demand.cli import CHECKSUMS_FILE, DEFAULT_FIXTURE_DIR, DEMAND_FILES, IO, main

pytestmark = pytest.mark.sumo


def _run_check(fixture_dir: Path) -> tuple[int, str, str]:
    out, err = io.StringIO(), io.StringIO()
    code = main(["rebuild-fixture", "--check", "--fixture-dir", str(fixture_dir)], IO(out, err))
    return code, out.getvalue(), err.getvalue()


def _snapshot(directory: Path) -> dict[str, bytes]:
    return {p.name: p.read_bytes() for p in sorted(directory.iterdir()) if p.is_file()}


def test_rebuild_fixture_check_matches_every_committed_checksum() -> None:
    """8.5: every rebuilt checksum equals CHECKSUMS; ``--check`` writes nothing."""
    before = _snapshot(DEFAULT_FIXTURE_DIR)
    code, out, _ = _run_check(DEFAULT_FIXTURE_DIR)
    mismatches = [line for line in out.splitlines() if line.startswith("MISMATCH")]
    # On a difference the failure prints role, expected and actual checksum (8.6).
    assert code == 0 and not mismatches, "\n".join(mismatches) or out
    assert "OK all five checksums match CHECKSUMS" in out
    assert _snapshot(DEFAULT_FIXTURE_DIR) == before


def test_rebuild_fixture_check_reports_role_and_both_checksums_on_a_difference(
    tmp_path: Path,
) -> None:
    """8.6: a CHECKSUMS entry that differs from the rebuild fails and names role and values."""
    fixture = tmp_path / "demand"
    shutil.copytree(DEFAULT_FIXTURE_DIR, fixture)
    lines = (fixture / CHECKSUMS_FILE).read_text(encoding="utf-8").splitlines()
    wrong = "sha256:" + "0" * 64
    tampered = [
        f"{wrong}  routes.rou.xml" if line.endswith("  routes.rou.xml") else line for line in lines
    ]
    (fixture / CHECKSUMS_FILE).write_text("\n".join(tampered) + "\n", encoding="utf-8")
    actual = dict(line.split("  ", 1)[::-1] for line in lines)["routes.rou.xml"]

    code, out, _ = _run_check(fixture)

    assert code == 1
    mismatches = [line for line in out.splitlines() if line.startswith("MISMATCH")]
    assert mismatches == [
        f"MISMATCH role={DEMAND_FILES['routes.rou.xml']} file=routes.rou.xml "
        f"expected={wrong} actual={actual}"
    ]
