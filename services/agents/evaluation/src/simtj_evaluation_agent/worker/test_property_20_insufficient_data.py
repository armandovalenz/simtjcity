"""Feature: ai-evaluation-agent, Property 20: Insufficient data lists exactly the failing runs, and
nothing is invoked.
Validates: Requirements 6.8, 6.1, 6.2, 6.3, 6.5, 6.7
"""

import copy
import importlib.util
from pathlib import Path
from typing import Any

from hypothesis import assume, given
from hypothesis import strategies as st

from simtj_evaluation_agent.contracts import D02_METRICS, parse_contract
from simtj_evaluation_agent.testing.generators import comparison_wires, parse_comparison
from simtj_evaluation_agent.testing.harness import WorkerWorld

_BUILDER = Path(__file__).resolve().parents[3] / "evals" / "build_fixtures.py"
_spec = importlib.util.spec_from_file_location("simtj_eval_build_fixtures", _BUILDER)
assert _spec is not None and _spec.loader is not None
_build = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_build)

RUN_MODES = ("ok", "FAILED", "CANCELLED", "no-manifest", "bad-manifest", "bad-metrics")


@st.composite
def scenarios(draw: st.DrawFn) -> tuple[dict[str, Any], list[str], list[tuple[str, str]]]:
    wire = draw(comparison_wires(comparable=True))
    run_ids = [p["runId"] for p in wire["provenance"]]
    modes = [draw(st.sampled_from(RUN_MODES)) for _ in run_ids]
    drop: list[tuple[str, str]] = []
    for candidate in wire["comparisonRunIds"]:
        for metric in D02_METRICS:
            if draw(st.integers(min_value=0, max_value=9)) == 0:
                drop.append((candidate, metric))
    return wire, modes, drop


def reference(wire: dict[str, Any], modes: list[str]) -> list[dict]:
    """An independent model of 6.2, 6.3 and 6.7, built from the scenario, not from the code."""
    expected: list[dict[str, Any]] = []
    flagged: set[str] = set()
    for entry, mode in zip(wire["provenance"], modes, strict=True):
        run_id = entry["runId"]
        if mode in ("FAILED", "CANCELLED"):
            expected.append({"runId": run_id, "reason": "RUN_NOT_SUCCEEDED", "status": mode})
        elif mode == "no-manifest":
            expected.append({"runId": run_id, "reason": "MANIFEST_MISSING"})
        elif mode in ("bad-manifest", "bad-metrics"):
            expected.append({"runId": run_id, "reason": "MANIFEST_INVALID"})
        else:
            continue
        flagged.add(run_id)
    present = {(d["candidateRunId"], d["metric"]) for d in wire["deltas"]}
    for candidate in wire["comparisonRunIds"]:
        if candidate in flagged:
            continue
        for metric in D02_METRICS:
            if (candidate, metric) not in present:
                expected.append({"runId": candidate, "reason": "METRIC_MISSING", "metric": metric})
    return expected


@given(scenarios())
def test_property_20_insufficient_data_lists_exactly_the_failing_runs(
    scenario: tuple[dict[str, Any], list[str], list[tuple[str, str]]],
) -> None:
    wire, modes, drop = scenario
    wire = copy.deepcopy(wire)
    wire["deltas"] = [
        d for d in wire["deltas"] if (d["candidateRunId"], d["metric"]) not in set(drop)
    ]
    assume(wire["deltas"] or not wire["comparable"])
    if not parse_contract("ComparisonResult", wire).ok:
        assume(False)
    comparison = parse_comparison(wire)
    expected = reference(wire, modes)
    assume(expected)
    statuses = {
        e["runId"]: m
        for e, m in zip(wire["provenance"], modes, strict=True)
        if m in ("FAILED", "CANCELLED")
    }
    missing = tuple(
        e["runId"] for e, m in zip(wire["provenance"], modes, strict=True) if m == "no-manifest"
    )
    case = _build.case_fixture(comparison, run_status=statuses, missing_manifest=missing)
    for entry, mode in zip(wire["provenance"], modes, strict=True):
        run = case["runs"][entry["runId"]]
        if mode == "bad-manifest":
            run["manifest"]["seed"] = "not-a-number"  # fails the ResultManifest contract
        elif mode == "bad-metrics":
            run["metrics"] = run["metrics"] + " "  # bytes no longer match the manifest checksum
    world = WorkerWorld(case=case)
    request_id = world.queue()
    world.runtime._script.clear()
    world.run(request_id)
    item = world.item(request_id)
    assert item["status"] == "INSUFFICIENT_DATA"
    assert item["insufficientRuns"] == expected
    assert item["suggestedAction"] == "RERUN"
    assert world.runtime.calls == []  # nothing is invoked (6.5)
    assert world.artifacts.writes == []  # and no object is written
