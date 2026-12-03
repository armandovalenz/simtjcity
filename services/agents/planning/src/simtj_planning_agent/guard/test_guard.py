"""Unit tests for the Output_Guard (Requirements 4.2, 4.4, 10.7, 14.4, 14.9).

The wording list used here is a TEST DOUBLE (``TEST_WORDING``); the packaged-list-equals-fixture
test fails by design until gap A-14 (the fixture) lands.
"""

from simtj_contracts import PlanningProposal, load_json

from simtj_planning_agent.guard.assumptions import synthetic_assumption
from simtj_planning_agent.guard.guard import guard_output
from simtj_planning_agent.guard.wording import (
    REPO_FIXTURE_PATH,
    CausalWordingList,
    find_causal_phrases,
    note_echo,
)
from simtj_planning_agent.testing.guard_support import (
    DEMAND,
    TEST_WORDING,
    make_candidate,
    make_ctx,
    make_index,
    make_output,
    to_raw,
)
from simtj_planning_agent.tools.ledger import ToolLedger


def run(doc_or_raw, ctx=None, index=None, ledger=None):
    ctx = ctx or make_ctx()
    raw = doc_or_raw if isinstance(doc_or_raw, str) else to_raw(doc_or_raw)
    return guard_output(raw, ctx, index or make_index(), ledger or ToolLedger(), TEST_WORDING)


def test_valid_output_is_kept_with_server_context() -> None:
    ctx = make_ctx()
    result = run(make_output([make_candidate(ctx)]), ctx)
    assert result.attempt_error is None and result.rejections == ()
    proposal = result.proposal
    assert isinstance(proposal, PlanningProposal)
    assert proposal.proposal_id == "prop-p1" and proposal.locale == "en-US"
    assert proposal.correlation_id == ctx.correlation_id and proposal.requires_user_approval is True
    assert [c.validated for c in proposal.candidates] == [False]


def test_la_causa_del_retraso_is_rejected_documenting_r06() -> None:
    ctx = make_ctx(locale="es-MX")
    cand = make_candidate(ctx, rationale="Revisar la causa del retraso en el cruce.")
    result = run(make_output([cand]), ctx)
    assert [(r.reason, r.candidate_index) for r in result.rejections] == [("CAUSAL_WORDING", 0)]
    assert result.attempt_error == "NO_CANDIDATE" and result.proposal is None


def test_source_request_id_is_server_set_and_a_model_value_is_dropped() -> None:
    ctx = make_ctx(source_request_id="req-01source")
    kept = run(make_output([make_candidate(ctx)], sourceRequestId="req-model-chose"), ctx)
    assert kept.proposal is not None and kept.proposal.source_request_id == "req-01source"
    bare = make_ctx()
    dropped = run(make_output([make_candidate(bare)], sourceRequestId="req-model-chose"), bare)
    assert dropped.proposal is not None and not isinstance(dropped.proposal.source_request_id, str)


def test_note_echo_boundary_23_vs_24_characters() -> None:
    note = "abcdefghijklmnopqrstuvwxyz"
    ctx_note = make_ctx(note=note[:23])
    echoed = make_candidate(ctx_note, rationale=f"See {note[:23]} here")
    assert run(make_output([echoed]), ctx_note).proposal is not None
    ctx24 = make_ctx(note=note[:24])
    echoed24 = make_candidate(ctx24, rationale=f"See {note[:24]} here")
    result = run(make_output([echoed24]), ctx24)
    assert [r.reason for r in result.rejections] == ["NOTE_ECHO"]
    assert note_echo("x" + note[:24].upper() + "y", note[:24]) is True
    assert note_echo("anything", "short") is False


def test_unknown_edge_is_recorded_with_exact_id_and_not_replaced() -> None:
    cand = make_candidate(
        operations=[
            {"opId": "op-1", "type": "REVERSE_DIRECTION", "edgeId": "e1"},
            {"opId": "op-2", "type": "REVERSE_DIRECTION", "edgeId": "ghost"},
        ],
    )
    other = make_candidate(candidate_id="cand-b")
    result = run(make_output([cand, other]))
    assert result.rejections[0].reason == "UNKNOWN_REFERENCE"
    assert result.rejections[0].detail == ("ghost",) and result.rejections[0].unresolved_count == 1
    assert result.proposal is not None and len(result.proposal.candidates) == 1
    assert result.proposal.candidates[0].candidate_id == "cand-b"


def test_not_json_top_level_schema_and_no_candidate() -> None:
    assert run("this is not json").attempt_error == "NOT_JSON"
    assert run("[1, 2]").attempt_error == "NOT_JSON"
    assert run(make_output([make_candidate()], predictedTravelTime=12)).attempt_error == (
        "TOP_LEVEL_SCHEMA"
    )
    assert run(make_output([make_candidate()], requiresUserApproval=False)).attempt_error == (
        "TOP_LEVEL_SCHEMA"
    )
    assert run(make_output([])).attempt_error == "NO_CANDIDATE"
    only_bad = make_candidate(rationale="")
    assert run(make_output([only_bad])).attempt_error == "NO_CANDIDATE"


def test_validated_true_removes_candidate_with_approval_flags() -> None:
    result = run(make_output([make_candidate(validated=True), make_candidate(candidate_id="b")]))
    assert [r.reason for r in result.rejections] == ["APPROVAL_FLAGS"]
    assert result.proposal is not None and len(result.proposal.candidates) == 1


def test_candidate_failing_two_checks_reports_the_first_in_order() -> None:
    ctx = make_ctx()
    # no synthetic assumption (second check) AND causal wording (fourth): reports the second
    cand = make_candidate(ctx, assumptions=["Something else."], rationale="This will reduce delay.")
    result = run(make_output([cand]), ctx)
    assert [r.reason for r in result.rejections] == ["SYNTHETIC_ASSUMPTION_MISSING"]
    # missing risks (first) beats everything
    cand2 = make_candidate(ctx, rationale="This will reduce delay.")
    del cand2["risks"]
    assert [r.reason for r in run(make_output([cand2]), ctx).rejections] == ["MISSING_FIELDS"]


def test_synthetic_assumption_text_per_locale() -> None:
    assert synthetic_assumption("en-US", DEMAND) == "Demand is synthetic, not observed. (demand-d1)"
    assert (
        synthetic_assumption("es-MX", DEMAND)
        == "La demanda es sintética, no observada. (demand-d1)"
    )


def test_numeric_claim_not_from_tools_is_rejected_and_tool_number_is_allowed() -> None:
    ctx = make_ctx()
    invented = make_candidate(ctx, rationale="This could save 15 percent of the delay.")
    assert [r.reason for r in run(make_output([invented]), ctx).rejections] == ["NUMERIC_TOKEN"]
    ledger = ToolLedger()
    ledger.record("get_baseline_metrics", ok=True, result={"metrics": {"meanStopCount": 15}})
    assert run(make_output([invented]), ctx, ledger=ledger).proposal is not None


def test_find_causal_phrases_word_boundaries() -> None:
    assert find_causal_phrases("A causal link", TEST_WORDING) == []
    assert find_causal_phrases("becauses", TEST_WORDING) == []
    assert find_causal_phrases("It CAUSES delay", TEST_WORDING) == ["causes"]
    assert find_causal_phrases("will   reduce", TEST_WORDING) == ["will reduce"]


def test_packaged_wording_list_equals_the_contract_fixture() -> None:
    """KNOWN BLOCKER (A-14): fails by design until the fixture is published (14.9)."""
    assert REPO_FIXTURE_PATH.is_file(), "packages/contracts/fixtures/wording/banned-wording.json"
    fixture = load_json(REPO_FIXTURE_PATH.read_bytes())
    loaded = CausalWordingList.load()
    assert {p: list(loaded.parts[p]) for p in loaded.parts} == fixture


def test_wording_module_imports_in_a_shallow_install_path() -> None:
    """Regression: a Lambda path such as /var/task has fewer than seven parents; computing the
    repo fixture path must not raise at import (it raised IndexError before the fix)."""
    from pathlib import Path

    from simtj_planning_agent.guard.wording import _repo_fixture_path

    shallow = Path("/var/task/simtj_planning_agent/guard/wording.py")
    assert _repo_fixture_path(shallow) is None
    assert _repo_fixture_path() is not None  # in this checkout the fixture path resolves


def test_shrunk_counterexample_short_undeclared_name_inside_other_text() -> None:
    """Committed counterexample of Property 17 (seed AEEBgWEBgXIBgWkAQQFBAEEA): the undeclared
    candidate field ``ari`` is removed although the stored text contains "ari" elsewhere."""
    from simtj_contracts import to_wire
    from simtj_contracts.canonical_json import canonical_json

    from simtj_planning_agent.guard.guard import guard_output
    from simtj_planning_agent.testing.guard_support import (
        TEST_WORDING,
        make_candidate,
        make_ctx,
        make_index,
        make_output,
        to_raw,
    )
    from simtj_planning_agent.tools.ledger import ToolLedger

    ctx = make_ctx()
    first = make_candidate(ctx, candidate_id="cand-a")
    first["ari"] = 0
    second = make_candidate(ctx, candidate_id="cand-b")
    result = guard_output(
        to_raw(make_output([first, second])), ctx, make_index(), ToolLedger(), TEST_WORDING
    )
    assert result.proposal is not None
    assert [c.candidate_id for c in result.proposal.candidates] == ["cand-b"]
    stored = canonical_json(to_wire(result.proposal))
    assert '"ari":' not in stored and "ari" in stored  # only inside other words
