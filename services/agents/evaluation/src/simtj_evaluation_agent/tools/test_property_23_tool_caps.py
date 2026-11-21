"""Feature: ai-evaluation-agent, Property 23: Tool results respect count and byte caps.

Validates: Requirements 8.4, 8.7, 8.8
"""

from typing import Any

from hypothesis import given
from hypothesis import strategies as st
from simtj_contracts import fixtures as _fixtures

from simtj_evaluation_agent.contracts import MAX_COMPARISON_RUNS, load_json, parse_contract
from simtj_evaluation_agent.limits import TOOL_MAX_RESPONSE_BYTES
from simtj_evaluation_agent.testing.generators import comparison_wires, ids
from simtj_evaluation_agent.tools.caps import cap_comparison, cap_result, size_bytes
from simtj_evaluation_agent.tools.shaping import (
    MANIFEST_SUMMARY_FIELDS,
    comparison_payload,
    manifest_summary,
)

_FIXTURE = _fixtures.FIXTURES_DIR / "valid"


def _wire(name: str) -> dict[str, Any]:
    return load_json((_FIXTURE / name / "1.0.0" / "succeeded.json").read_bytes())


_RUN, _MANIFEST = _wire("run"), _wire("result-manifest")


def _payload_lists() -> st.SearchStrategy[dict[str, Any]]:
    item = st.fixed_dictionaries({"k": st.text(max_size=30), "n": st.integers(0, 10**6)})
    return st.fixed_dictionaries(
        {
            "deltas": st.lists(item, max_size=20),
            "mismatches": st.lists(item, max_size=20),
            "provenance": st.lists(item, max_size=60),
            "disclosures": st.lists(item, max_size=60),
            "labels": st.lists(item, max_size=60),
        }
    )


def check_generic_caps(payload: dict[str, Any], limit: int) -> None:
    protected = {"deltas", "mismatches"}
    # The smallest result possible: unprotected lists emptied, `truncated` set.
    floor = size_bytes(
        {k: (v if k in protected else []) for k, v in payload.items()} | {"truncated": True}
    )
    result = cap_result(payload, protected, limit)
    for key in protected:
        assert result[key] == payload[key]  # never shortened
    dropped = False
    for key, original in payload.items():
        assert result[key] == original[: len(result[key])]  # a prefix
        dropped = dropped or len(result[key]) < len(original)
    assert bool(result.get("truncated", False)) is dropped
    if floor <= limit:
        assert size_bytes(result) <= limit


def check_comparison_caps(wire: dict[str, Any], limit: int) -> None:
    c = parse_contract("ComparisonResult", wire).value
    payload = comparison_payload(c)
    core = size_bytes({"deltas": payload["deltas"], "mismatches": payload["mismatches"]})
    result = cap_comparison(payload, limit)
    if core > limit:
        assert result == {"error": {"code": "COMPARISON_TOO_LARGE"}}
        return
    assert result["deltas"] == payload["deltas"] and result["mismatches"] == payload["mismatches"]
    dropped = False
    for key in ("demandTotals", "provenance", "disclosures", "limitations", "labels"):
        if key in payload:
            assert result[key] == payload[key][: len(result[key])]
            dropped = dropped or len(result[key]) < len(payload[key])
    assert bool(result.get("truncated", False)) is dropped
    trimmed = {
        k: (
            [] if k in ("demandTotals", "provenance", "disclosures", "limitations", "labels") else v
        )
        for k, v in payload.items()
    } | {"truncated": True}
    if size_bytes(trimmed) <= limit:  # otherwise only non-trimmable scalars remain over the cap
        assert size_bytes(result) <= limit
    if size_bytes(payload) <= limit:
        assert result == payload  # unchanged when it fits (8.3)


_RUNS = st.lists(
    st.tuples(ids("run"), st.integers(0, 2**31 - 1), st.integers(60, 7200)),
    min_size=1,
    max_size=1 + MAX_COMPARISON_RUNS,
    unique_by=lambda t: t[0],
)


def check_manifest_summaries(
    runs: list[tuple[str, int, int]],
) -> None:
    summaries = []
    for run_id, seed, duration in runs:
        manifest = parse_contract(
            "ResultManifest",
            {**_MANIFEST, "runId": run_id, "seed": seed, "durationSeconds": duration},
        )
        run = parse_contract(
            "Run", {**_RUN, "runId": run_id, "seed": seed, "durationSeconds": duration}
        )
        assert manifest.ok and run.ok, (manifest.issues, run.issues)
        summaries.append(manifest_summary(run.value, manifest.value))
    assert len(summaries) <= 1 + MAX_COMPARISON_RUNS
    for summary in summaries:
        assert tuple(summary) == MANIFEST_SUMMARY_FIELDS
    assert size_bytes({"runs": summaries}) <= TOOL_MAX_RESPONSE_BYTES


@given(
    st.one_of(
        st.tuples(st.just("generic"), _payload_lists(), st.integers(200, 6000)),
        st.tuples(st.just("comparison"), comparison_wires(), st.integers(300, 60000)),
        st.tuples(st.just("manifests"), _RUNS),
    )
)
def test_property_23_tool_results_respect_count_and_byte_caps(case: tuple) -> None:
    {
        "generic": check_generic_caps,
        "comparison": check_comparison_caps,
        "manifests": check_manifest_summaries,
    }[case[0]](*case[1:])
