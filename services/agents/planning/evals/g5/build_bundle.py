"""Build or check the G5 handoff bundle (task 12.12). MODEL MODE: RECORDED (not a live model).

    uv run python services/agents/planning/evals/g5/build_bundle.py           # write
    uv run python services/agents/planning/evals/g5/build_bundle.py --check   # compare only

Runs the ``reduce-travel-time-en-us`` Eval_Dataset case through the Recorded_Model path of the
eval suite (API and worker on the in-memory FAKES, the agent in process, the Fixture_Api FAKE of
the read APIs) with fixed IDs, a fixed clock and a fixed nonce, and writes what the planning
side hands to the Approval_Endpoint:

- ``result.json``: the Proposal_Artifact bytes, exactly as stored.
- ``proposal-pointer.json``: the ``PROPOSAL#<proposalId>`` / ``META`` item.
- ``planning-request.json``: the ``PLANREQ#<requestId>`` / ``META`` item.
- ``approve-request.json``: ``candidateId``, ``expectedHeadVersionId`` of the fixture baseline
  and an ``Idempotency-Key``.

``--check`` writes nothing, prints every differing file and exits 1 on any difference.
"""

import json
import sys
from pathlib import Path
from typing import Any

from simtj_planning_agent.testing.eval_support import EvalRun, load_case, load_recording
from simtj_planning_agent.testing.fakes import VERSION_ID

HERE = Path(__file__).resolve().parent
# Data files live under fixtures/ so the root .prettierignore (**/fixtures/**) keeps
# result.json byte-exact: it is the canonical artifact whose SHA-256 the pointer records.
OUT = HERE / "fixtures"
CASE_ID = "reduce-travel-time-en-us"
APPROVE_KEY = "g5-approve-key-0000000001"


def _json(doc: Any) -> bytes:
    return (json.dumps(doc, indent=2, ensure_ascii=False, sort_keys=True) + "\n").encode("utf-8")


def build() -> dict[str, bytes]:
    run = EvalRun(
        load_case(CASE_ID),
        load_recording(CASE_ID),
        id_offset=0,  # first IDs of SeqIdSource: req-…01, prop-000001, fixed correlationId
        nonce_seed=5,
        monotonic=lambda: 0.0,  # fixed agent latency
    )
    status, view, item = run.run()
    if status != 200 or view["status"] != "SUCCEEDED":
        raise SystemExit(f"bundle case did not succeed: {view.get('status')}")
    (pointer,) = run.world.store.items_with_prefix("PROPOSAL#")
    result = run.world.artifacts.objects[pointer["resultS3Key"]]
    approve = {
        "projectId": pointer["projectId"],
        "proposalId": pointer["proposalId"],
        "candidateId": view["proposal"]["candidates"][0]["candidateId"],
        "headers": {"Idempotency-Key": APPROVE_KEY},
        "body": {"expectedHeadVersionId": VERSION_ID},
    }
    return {
        "result.json": result,
        "proposal-pointer.json": _json(pointer),
        "planning-request.json": _json(item),
        "approve-request.json": _json(approve),
    }


def main(argv: list[str]) -> int:
    files = build()
    if "--check" in argv:
        differing = [
            name
            for name, data in sorted(files.items())
            if not (OUT / name).is_file() or (OUT / name).read_bytes() != data
        ]
        for name in differing:
            print(f"differs: evals/g5/fixtures/{name}")
        print("G5 bundle up to date" if not differing else "G5 bundle is stale")
        return 1 if differing else 0
    for name, data in files.items():
        (OUT / name).write_bytes(data)
        print(f"wrote evals/g5/fixtures/{name}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
