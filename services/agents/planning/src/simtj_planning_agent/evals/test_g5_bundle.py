"""The committed G5 bundle is current and self-consistent (task 12.12).

MODEL MODE: RECORDED (not a live model).
"""

import hashlib
import subprocess
import sys

from simtj_contracts import load_json, parse_contract

from simtj_planning_agent.testing.eval_support import EVALS_DIR

G5 = EVALS_DIR / "g5"
DATA = G5 / "fixtures"


def test_build_bundle_check_reports_no_difference() -> None:
    done = subprocess.run(
        [sys.executable, str(G5 / "build_bundle.py"), "--check"],
        capture_output=True,
        text=True,
        check=False,
        timeout=300,
    )
    assert done.returncode == 0, done.stdout + done.stderr
    assert "G5 bundle up to date" in done.stdout


def test_pointer_checksum_matches_the_artifact_and_the_request() -> None:
    raw = (DATA / "result.json").read_bytes()
    pointer = load_json((DATA / "proposal-pointer.json").read_bytes())
    request = load_json((DATA / "planning-request.json").read_bytes())
    approve = load_json((DATA / "approve-request.json").read_bytes())
    checksum = "sha256:" + hashlib.sha256(raw).hexdigest()
    assert pointer["resultChecksum"] == checksum == request["resultChecksum"]
    assert pointer["resultS3Key"] == request["resultS3Key"]
    assert request["status"] == "SUCCEEDED"
    proposal = load_json(raw)
    assert parse_contract("PlanningProposal", proposal).ok
    assert proposal["proposalId"] == pointer["proposalId"] == approve["proposalId"]
    assert proposal["requiresUserApproval"] is True
    assert all(c["validated"] is False for c in proposal["candidates"])
    assert approve["body"] == {"expectedHeadVersionId": proposal["sourceScenarioVersionId"]}
