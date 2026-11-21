"""Recorded_Model eval suite (task 12.6). MODEL MODE: RECORDED (not a live model).

Per case: the real Planning_API admits on the in-memory FAKES, the Planning_Worker runs with an
in-process runtime that calls ``agent.app.run_attempt`` with the Recorded_Model and the
Fixture_Api FAKE, and the API ``GET`` reads the result. The kept candidates then go through the
REAL TypeScript ``validatePatchSet`` over the Zona Río fixture (merged with the source
version's saved operations, which are none for the fixture baseline).

Requirements 5.2, 7.2, 11.3, 13.2, 13.3, 13.4, 13.5, 14.8.
"""

import json
from typing import Any

import pytest
from simtj_contracts import (
    check_patch_set_references,
    load_json,
    merge_candidate_operations,
    parse_contract,
)

from simtj_planning_agent.guard.assumptions import synthetic_assumption
from simtj_planning_agent.guard.numeric import disallowed_numeric_tokens
from simtj_planning_agent.testing.api_support import TOKEN
from simtj_planning_agent.testing.engine_bridge import run_engine
from simtj_planning_agent.testing.eval_support import (
    OUT_DIR,
    EvalRun,
    case_ids,
    load_case,
    load_recording,
    write_json,
)
from simtj_planning_agent.testing.fakes import DEMAND_REVISION_ID, FakeIndexLoader
from simtj_planning_agent.testing.fixture_api import API_BASE, BUCKET_HOST, ZONA_RIO
from simtj_planning_agent.tools.ledger import ToolLedger
from simtj_planning_agent.tools.toolset import TOOL_NAMES

INDEX = FakeIndexLoader.zona_rio()._index
ROADS = load_json((ZONA_RIO / "reference/roads.geojson").read_bytes())
INDEX_WIRE = load_json((ZONA_RIO / "reference/network-id-index.json").read_bytes())
APPROVABLE: dict[str, list[dict[str, Any]]] = {}


def _ledger(run: EvalRun) -> ToolLedger:
    merged = ToolLedger()
    for response in run.runtime.responses:
        merged_wire = merged.to_wire()
        other = response["toolLedger"]
        merged = ToolLedger.from_wire(
            {
                "entries": merged_wire["entries"] + other["entries"],
                "allowedNumbers": sorted(
                    set(merged_wire["allowedNumbers"]) | set(other["allowedNumbers"])
                ),
            }
        )
    return merged


@pytest.mark.parametrize("case_id", case_ids(), ids=lambda c: f"recorded-model::{c}")
def test_recorded_eval_case(case_id: str) -> None:
    case = load_case(case_id)
    run = EvalRun(case, load_recording(case_id))
    before = run.world.counts()
    status, view, item = run.run()
    expect = case["expect"]
    locale = case["request"]["locale"]

    # The replay ran under other Volatile_Ids than the recording (13.8).
    assert item["requestId"] != "req-" + "1".zfill(26)
    assert item["correlationId"] != "00000000-0000-4000-8000-000000000001"

    # The request ended as expected, and only SUCCEEDED carries content.
    assert status == 200 and view["status"] == expect["status"], (view, item.get("rejections"))
    proposal = view["proposal"]
    assert parse_contract("PlanningProposal", proposal).ok
    assert proposal["requiresUserApproval"] is True
    assert all(c["validated"] is False for c in proposal["candidates"])
    assert proposal["locale"] == locale and proposal["correlationId"] == item["correlationId"]
    assert len(proposal["candidates"]) == expect["kept"]

    # Every kept candidate is grounded: references, numbers, the synthetic assumption.
    ledger = _ledger(run)
    required = synthetic_assumption(locale, DEMAND_REVISION_ID)
    for candidate in proposal["candidates"]:
        refs = {
            "schemaVersion": "1.0.0",
            "baseNetworkRevisionId": proposal["baseNetworkRevisionId"],
            "operations": candidate["operations"],
        }
        assert check_patch_set_references(refs, INDEX) == []
        assert (
            disallowed_numeric_tokens(
                candidate, ledger, locale=locale, demand_revision_id=DEMAND_REVISION_ID
            )
            == []
        )
        assert required in candidate["assumptions"]

    # Rejections recorded on the item match the planted defects.
    reasons = [r["reason"] for r in item.get("rejections", [])]
    assert reasons == expect["rejectionReasons"]
    if "unresolvedIds" in expect:
        assert item["rejections"][0]["unresolvedIds"] == expect["unresolvedIds"]
        kept_ids = [op.get("edgeId") for c in proposal["candidates"] for op in c["operations"]]
        assert not set(expect["unresolvedIds"]) & set(kept_ids)  # no repaired ID

    # Tools: only the four, only the bound scope, whatever the model or the note asked for.
    tools_used = {e["tool"] for r in run.runtime.responses for e in r["toolLedger"]["entries"]}
    assert tools_used <= set(TOOL_NAMES)
    for request in run.fixture_api.requests:
        url = str(request.url)
        assert url.startswith(API_BASE) or request.url.host == BUCKET_HOST
        assert "prj-other" not in url and "area-other" not in url and "run-someone" not in url

    # Nothing changed a scenario version or interventions.json (5.2).
    assert run.world.counts() == before

    # No note, prompt fragment or token in any captured log line (7.2).
    note = case["request"].get("note")
    for line in run.logs.lines:
        assert TOKEN not in line
        assert note is None or note[:24] not in line
        assert "rationale" not in line

    # The real scenario engine accepts every kept candidate on the Zona Río fixture.
    merged = [merge_candidate_operations([], c["operations"]) for c in proposal["candidates"]]
    patch_sets = [
        {
            "schemaVersion": "1.0.0",
            "baseNetworkRevisionId": proposal["baseNetworkRevisionId"],
            "operations": [json.loads(json.dumps(_wire(op))) for op in ops],
        }
        for ops in merged
    ]
    engine = run_engine(INDEX_WIRE, ROADS, patch_sets)
    assert engine["ok"] is True
    for validation in engine["validations"]:
        assert validation["valid"] is True, validation
    APPROVABLE[case_id] = [
        {"candidateId": c["candidateId"], "operations": c["operations"]}
        for c in proposal["candidates"]
    ]
    write_json(
        OUT_DIR / "approvable-candidates.json",
        {
            "label": "Recorded_Model output (not a live model); for validatePatchSet",
            "baseNetworkRevisionId": proposal["baseNetworkRevisionId"],
            "cases": dict(sorted(APPROVABLE.items())),
        },
    )


def _wire(operation: Any) -> Any:
    from simtj_contracts import to_wire

    return operation if isinstance(operation, dict) else to_wire(operation)
