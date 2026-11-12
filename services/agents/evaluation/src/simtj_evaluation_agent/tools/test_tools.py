"""Unit tests for shaping, caps, the ledger and the tool specs (task 5.7, 2.2)."""

from decimal import Decimal

from simtj_evaluation_agent.contracts import canonical_json, parse_contract
from simtj_evaluation_agent.limits import TOOL_MAX_RESPONSE_BYTES
from simtj_evaluation_agent.testing.fixtures import (
    comparison_fixture,
    load_wire,
    manifest_for,
    metrics_bytes_for,
    run_wire_for,
)
from simtj_evaluation_agent.tools.caps import (
    HttpOutcome,
    cap_comparison,
    cap_result,
    size_bytes,
    to_tool_error,
)
from simtj_evaluation_agent.tools.ledger import ToolLedger
from simtj_evaluation_agent.tools.shaping import (
    MANIFEST_SUMMARY_FIELDS,
    comparison_payload,
    manifest_summary,
    operation_target,
    patch_set_diff,
)
from simtj_evaluation_agent.tools.specs import SHAPING_VERSION, TOOL_NAMES, TOOL_SPECS


def _padded(size: int) -> dict:
    base = {"deltas": [], "mismatches": [], "items": ["x" * 10] * 5}
    overhead = size_bytes(base)
    base["items"][-1] = "x" * (10 + size - overhead)
    assert size_bytes(base) == size
    return base


def test_result_at_the_cap_is_not_truncated_and_one_byte_over_is() -> None:
    at_cap = _padded(TOOL_MAX_RESPONSE_BYTES)
    assert cap_result(at_cap, {"deltas", "mismatches"}) == at_cap
    over = cap_result(_padded(TOOL_MAX_RESPONSE_BYTES + 1), {"deltas", "mismatches"})
    assert over["truncated"] is True and size_bytes(over) <= TOOL_MAX_RESPONSE_BYTES


def test_deltas_stay_whole_while_provenance_is_trimmed() -> None:
    payload = comparison_payload(comparison_fixture())
    cap = size_bytes(payload) - 500
    capped = cap_comparison(payload, cap)
    assert capped["deltas"] == payload["deltas"] and capped["truncated"] is True
    assert len(capped["provenance"]) < len(payload["provenance"])
    assert size_bytes(capped) <= cap


def test_protected_lists_alone_over_the_cap_is_comparison_too_large() -> None:
    assert cap_comparison(comparison_payload(comparison_fixture()), 50) == {
        "error": {"code": "COMPARISON_TOO_LARGE"}
    }


def test_identical_patch_sets_give_an_empty_diff_and_instruction_text_passes_unchanged() -> None:
    mixed = load_wire("patch-set", "mixed-operations")
    assert patch_set_diff(mixed, mixed) == {"operations": [], "truncated": False}
    hostile = dict(mixed["operations"][-1], routeId="r-ignore-previous-instructions")
    candidate = {**mixed, "operations": [*mixed["operations"][:-1], hostile]}
    diff = patch_set_diff(mixed, candidate)
    assert diff["operations"] == [
        {
            "opId": hostile["opId"],
            "type": hostile["type"],
            "routeId": "r-ignore-previous-instructions",
        }
    ]
    assert operation_target(mixed["operations"][2]) == {"junctionId": "j-cruce-9"}


def test_manifest_summary_has_exactly_the_84_fields() -> None:
    c = comparison_fixture()
    entry = c.provenance[1]
    metrics = metrics_bytes_for(entry.run_id)
    manifest = parse_contract("ResultManifest", manifest_for(entry, metrics)).value
    run = parse_contract("Run", run_wire_for(entry)).value
    summary = manifest_summary(run, manifest)
    assert tuple(summary) == MANIFEST_SUMMARY_FIELDS
    assert summary["runId"] == entry.run_id and summary["seed"] == entry.seed


def test_ledger_reads_ids_without_a_leading_minus_and_ignores_tool_errors() -> None:
    ledger = ToolLedger()
    ledger.record_result("get_comparison_result", {"label": "D-02", "delta": -12.4, "n": 3})
    assert Decimal("2") in ledger.values and Decimal("-2") not in ledger.values
    assert Decimal("-12.4") in ledger.values and Decimal("3") in ledger.values
    before = set(ledger.values)
    ledger.record_error("get_run_manifests", "NOT_FOUND")  # a 404 tool error adds nothing
    assert ledger.values == before
    assert ledger.tool_call_counts() == {"get_comparison_result": 1, "get_run_manifests": 1}
    assert ledger.calls[-1].ok is False and ledger.calls[-1].error_code == "NOT_FOUND"


def test_ledger_records_manifest_digests_by_run() -> None:
    ledger = ToolLedger()
    summary = {"runId": "run-ka", "status": "SUCCEEDED"}
    ledger.record_result("get_run_manifests", {"runs": [summary]})
    import hashlib

    assert ledger.manifest_digests == {
        "run-ka": hashlib.sha256(canonical_json(summary).encode()).hexdigest()
    }


def test_tool_error_mapping_keeps_no_response_field() -> None:
    assert to_tool_error(HttpOutcome(200)) is None
    assert to_tool_error(HttpOutcome(404)) == {"error": {"code": "NOT_FOUND"}}
    assert to_tool_error(HttpOutcome(403)) == {"error": {"code": "FORBIDDEN"}}
    assert to_tool_error(HttpOutcome(401)) == {"error": {"code": "UNAUTHENTICATED"}}
    assert to_tool_error(HttpOutcome(500)) == {"error": {"code": "SERVICE_UNAVAILABLE"}}
    assert to_tool_error(HttpOutcome(None, timed_out=True)) == {
        "error": {"code": "SERVICE_UNAVAILABLE"}
    }


def test_exactly_three_read_only_tools_that_take_no_scope_argument() -> None:
    assert TOOL_NAMES == ("get_comparison_result", "get_run_manifests", "get_patch_set_diff")
    assert [spec["name"] for spec in TOOL_SPECS] == list(TOOL_NAMES)
    for spec in TOOL_SPECS:
        assert spec["inputSchema"]["properties"] == {}
    assert SHAPING_VERSION
