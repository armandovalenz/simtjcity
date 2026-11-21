import copy
from datetime import datetime
from typing import Any

from hypothesis import given
from hypothesis import strategies as st
from simtj_contracts import Run, RunMetrics, load_json, parse_contract
from simtj_contracts.fixtures import FIXTURES_DIR

from simtj_planning_agent.contract_refs import D02_METRICS
from simtj_planning_agent.tools.shaping import baseline_metrics, select_verified_run

_RUN_DIR = FIXTURES_DIR / "valid" / "run" / "1.0.0"
_TEMPLATES = {
    name: load_json((_RUN_DIR / f"{name}.json").read_bytes())
    for name in ("succeeded", "created", "failed", "running-cancel-requested")
}
_METRICS = load_json(
    (FIXTURES_DIR / "valid" / "run-metrics" / "1.0.0" / "metrics.json").read_bytes()
)

_VERSIONS = ["v000001", "v000002", "v000003"]
_UPDATED = st.sampled_from(
    [
        "2026-11-01T09:10:00Z",
        "2026-11-01T09:10:00.500Z",
        "2026-11-01T09:10:01Z",
        "2026-11-02T00:00:00Z",
    ]
)


@st.composite
def _run_entry(draw: st.DrawFn, index: int) -> tuple[Run, RunMetrics | None]:
    doc: dict[str, Any] = copy.deepcopy(_TEMPLATES[draw(st.sampled_from(sorted(_TEMPLATES)))])
    doc["runId"] = f"run-{draw(st.sampled_from(['a', 'b', 'c']))}{index}"
    doc["scenarioVersionId"] = draw(st.sampled_from(_VERSIONS))
    doc["updatedAt"] = draw(_UPDATED)
    run = parse_contract("Run", doc)
    assert run.ok, run.issues
    metrics: RunMetrics | None = None
    if draw(st.booleans()):  # results readable and verified
        mdoc = copy.deepcopy(_METRICS)
        mdoc["runId"] = doc["runId"]
        mdoc["meanTravelTimeSeconds"] = draw(st.floats(1, 1000, allow_nan=False))
        mdoc["throughputVehicles"] = draw(st.integers(0, 100000))
        parsed = parse_contract("RunMetrics", mdoc)
        assert parsed.ok, parsed.issues
        metrics = parsed.value  # type: ignore[assignment]
    return run.value, metrics  # type: ignore[return-value]


@st.composite
def _runs_and_version(draw: st.DrawFn) -> tuple[list[tuple[Run, RunMetrics | None]], str]:
    count = draw(st.integers(0, 6))
    entries = [draw(_run_entry(i)) for i in range(count)]
    return entries, draw(st.sampled_from(_VERSIONS))


@given(_runs_and_version())
def test_property_10_baseline_metrics_come_only_from_a_verified_run_of_the_source_version(
    case: tuple[list[tuple[Run, RunMetrics | None]], str],
) -> None:
    """Feature: ai-planning-agent, Property 10: Baseline metrics come only from a verified run of the source version

    Validates: Requirements 2.7, 2.8
    """
    entries, version = case
    runs = [r for r, _ in entries]
    metrics_by_run = {r.run_id: m for r, m in entries}
    chosen = select_verified_run(runs, version)
    result = baseline_metrics(chosen, metrics_by_run[chosen.run_id] if chosen else None)

    eligible = [r for r in runs if r.status == "SUCCEEDED" and r.scenario_version_id == version]
    if chosen is None:
        assert eligible == []
    else:
        assert chosen.status == "SUCCEEDED" and chosen.scenario_version_id == version
        newest = max(eligible, key=lambda r: (datetime.fromisoformat(r.updated_at), r.run_id))
        assert chosen.run_id == newest.run_id

    readable = chosen is not None and metrics_by_run[chosen.run_id] is not None
    if not readable:
        assert result == {"available": False, "reason": "NO_VERIFIED_RUN"}
        return
    assert result["available"] is True and result["runId"] == chosen.run_id  # type: ignore[union-attr]
    assert set(result["metrics"]) == set(D02_METRICS)
    wire = metrics_by_run[chosen.run_id].model_dump(by_alias=True)  # type: ignore[union-attr]
    assert result["metrics"] == {name: wire[name] for name in D02_METRICS}
    assert result["labels"] == ["SYNTHETIC_DEMAND", "SIMULATED"]
