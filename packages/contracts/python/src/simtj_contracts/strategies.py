"""Hypothesis strategies for the contracts the product agents test against (DC-34).

Test support, not part of the runtime surface: ``simtj_contracts/__init__`` does not import
this module, so ``hypothesis`` (a dev dependency) is needed only by tests that import it.

Every strategy yields a **wire document** (a ``dict`` with ``camelCase`` keys, as
``load_json`` returns), which ``parse_contract`` accepts: a test can feed it to the real
Contract, mutate one field to build an invalid case, or parse it into the public model.
Sizes stay inside the Contract_Constants bounds, so a document is never rejected for size
alone. IDs use a short lowercase alphanumeric suffix, so they match ``ID_PATTERNS``.

Strategies: ``ids(prefix)``, ``sumo_ids()``, ``operations()``, ``patch_sets()``,
``network_id_indexes()``, ``planning_proposals()``, ``runs()``, ``result_manifests()``,
``signal_state_chunks()`` and ``comparison_results()``.
"""

from typing import Any

from hypothesis import strategies as st

from simtj_contracts._generated.constants import (
    BETTER_DIRECTION,
    CONNECTION_STATES,
    D02_METRICS,
    MAX_COMPARISON_RUNS,
    MAX_STOPS_PER_ROUTE,
    METRIC_UNITS,
    PLANNING_GOALS,
    VEHICLE_CLASSES,
)

CORRELATION_ID = "11111111-2222-3333-4444-555555555555"
USER_SUB = "0b6f1c3e-6a4e-4d2b-9f1a-2c3d4e5f6a7b"
TIMESTAMP = "2026-10-30T20:00:00Z"
CHECKSUM = "sha256:" + "0" * 64

_ALNUM = "abcdefghijklmnopqrstuvwxyz0123456789"
# SUMO IDs allow printable ASCII except "/"; a few characters real networks use are included.
_SUMO_ALPHABET = _ALNUM + "-_#:."
_MISMATCH_FIELDS = (
    "networkRevisionId",
    "demandRevisionId",
    "seed",
    "durationSeconds",
    "sumoVersion",
)


def ids(prefix: str) -> st.SearchStrategy[str]:
    """An ID with ``prefix`` (``"prj"``, ``"run"``, ...) matching ``ID_PATTERNS[prefix]``."""
    return st.text(alphabet=_ALNUM, min_size=1, max_size=8).map(lambda s: f"{prefix}-k{s}")


def sumo_ids(max_size: int = 24) -> st.SearchStrategy[str]:
    """A SUMO-native ID: 1 to ``max_size`` characters of printable ASCII without ``/``."""
    return st.text(alphabet=_SUMO_ALPHABET, min_size=1, max_size=max_size)


def version_ids() -> st.SearchStrategy[str]:
    """A scenario version ID, ``v000001`` to ``v000999``."""
    return st.integers(1, 999).map(lambda n: f"v{n:06d}")


def _unique_sumo_ids(draw: st.DrawFn, count: int) -> list[str]:
    """``count`` distinct SUMO IDs, each made distinct by its index."""
    return [f"{draw(sumo_ids(12))}~{index}" for index in range(count)]


@st.composite
def operations(draw: st.DrawFn, index: int = 0) -> dict[str, Any]:
    """One operation. ``index`` makes its ``opId`` and target IDs unique within a list."""
    kind = draw(
        st.sampled_from(
            (
                "REVERSE_DIRECTION",
                "SET_EDGE_DIRECTION",
                "SET_SIGNAL_PHASE",
                "UPSERT_TRANSIT_ROUTE",
                "REMOVE_TRANSIT_ROUTE",
                "ADD_TRAFFIC_SIGNAL",
                "REMOVE_TRAFFIC_SIGNAL",
            )
        )
    )
    op_id = f"op-k{index}x{draw(st.text(alphabet=_ALNUM, min_size=1, max_size=4))}"
    target = f"{draw(sumo_ids(12))}~{index}"
    if kind == "REVERSE_DIRECTION":
        return {"opId": op_id, "type": kind, "edgeId": target}
    if kind == "SET_EDGE_DIRECTION":
        direction = draw(st.sampled_from(("ONE_WAY_FORWARD", "ONE_WAY_REVERSE", "TWO_WAY")))
        return {"opId": op_id, "type": kind, "edgeId": target, "direction": direction}
    if kind == "SET_SIGNAL_PHASE":
        return {
            "opId": op_id,
            "type": kind,
            "junctionId": target,
            "phaseId": draw(sumo_ids(8)),
            "durationSeconds": draw(st.integers(1, 120)),
        }
    if kind in ("ADD_TRAFFIC_SIGNAL", "REMOVE_TRAFFIC_SIGNAL"):
        return {"opId": op_id, "type": kind, "junctionId": target}
    if kind == "REMOVE_TRANSIT_ROUTE":
        return {"opId": op_id, "type": kind, "routeId": target}
    stop_count = draw(st.integers(2, min(8, MAX_STOPS_PER_ROUTE)))
    return {
        "opId": op_id,
        "type": kind,
        "routeId": target,
        "name": draw(st.text(alphabet=_ALNUM + " ", min_size=1, max_size=20)).strip() or "route",
        "mode": "BUS",
        "stopIds": _unique_sumo_ids(draw, stop_count),
        "headwayMinutes": draw(st.integers(1, 120)),
    }


@st.composite
def _operation_list(draw: st.DrawFn, max_size: int = 6) -> list[dict[str, Any]]:
    count = draw(st.integers(0, max_size))
    return [draw(operations(index)) for index in range(count)]


@st.composite
def patch_sets(draw: st.DrawFn, max_operations: int = 6) -> dict[str, Any]:
    """A ``PatchSet``: unique ``opId`` values and no two operations on one target."""
    return {
        "schemaVersion": "1.0.0",
        "baseNetworkRevisionId": draw(ids("net")),
        "operations": draw(_operation_list(max_operations)),
    }


@st.composite
def network_id_indexes(draw: st.DrawFn) -> dict[str, Any]:
    """A ``NetworkIdIndex`` whose lists are unique and whose signal junctions are junctions."""
    edge_count = draw(st.integers(0, 8))
    junction_count = draw(st.integers(0, 6))
    junctions = [f"j{index}" for index in range(junction_count)]
    signalized = draw(st.lists(st.sampled_from(junctions), unique=True)) if junctions else []
    return {
        "schemaVersion": "1.0.0",
        "networkRevisionId": draw(ids("net")),
        "edgeIds": [f"e{index}" for index in range(edge_count)],
        "junctionIds": junctions,
        "signalizedJunctionIds": [
            {
                "junctionId": junction,
                "phaseIds": [f"p{phase}" for phase in range(draw(st.integers(1, 4)))],
            }
            for junction in signalized
        ],
        "transitStopIds": [f"stop{index}" for index in range(draw(st.integers(0, 4)))],
        "transitRouteIds": [f"route{index}" for index in range(draw(st.integers(0, 3)))],
    }


@st.composite
def planning_proposals(draw: st.DrawFn, max_candidates: int = 3) -> dict[str, Any]:
    """A ``PlanningProposal``: unique candidate IDs, ``requiresUserApproval`` true."""
    count = draw(st.integers(1, max_candidates))
    candidates = [
        {
            "candidateId": f"cand{index}",
            "operations": draw(_operation_list(4)),
            "rationale": "Consider a change on this corridor; no outcome is predicted.",
            "assumptions": ["Demand is synthetic."],
            "validated": False,
        }
        for index in range(count)
    ]
    return {
        "schemaVersion": "1.0.0",
        "proposalId": draw(ids("prop")),
        "projectId": draw(ids("prj")),
        "sourceScenarioVersionId": draw(version_ids()),
        "baseNetworkRevisionId": draw(ids("net")),
        "goal": draw(st.sampled_from(PLANNING_GOALS)),
        "candidates": candidates,
        "requiresUserApproval": True,
        "correlationId": CORRELATION_ID,
        "createdAt": TIMESTAMP,
    }


@st.composite
def runs(draw: st.DrawFn) -> dict[str, Any]:
    """A ``Run`` in ``CREATED``, ``RUNNING``, ``SUCCEEDED`` or ``FAILED``, with coupled fields."""
    run_id = draw(ids("run"))
    project_id = draw(ids("prj"))
    status = draw(st.sampled_from(("CREATED", "RUNNING", "SUCCEEDED", "FAILED")))
    wire: dict[str, Any] = {
        "schemaVersion": "1.0.0",
        "runId": run_id,
        "projectId": project_id,
        "scenarioId": draw(ids("scn")),
        "scenarioVersionId": draw(version_ids()),
        "networkRevisionId": draw(ids("net")),
        "demandRevisionId": draw(ids("demand")),
        "seed": draw(st.integers(0, 2_147_483_647)),
        "durationSeconds": draw(st.integers(60, 7200)),
        "status": status,
        "idempotencyKey": "idem-" + draw(st.text(alphabet=_ALNUM, min_size=12, max_size=32)),
        "correlationId": CORRELATION_ID,
        "createdBy": USER_SUB,
        "createdAt": TIMESTAMP,
        "updatedAt": TIMESTAMP,
    }
    if status == "SUCCEEDED":
        wire["resultManifestS3Key"] = f"projects/{project_id}/runs/{run_id}/outputs/manifest.json"
        wire["runFingerprint"] = CHECKSUM
    elif status == "FAILED":
        wire["failure"] = {
            "category": "SUMO_ERROR",
            "code": "DEMAND_TOOL_FAILED",
            "message": "SUMO exited with an error.",
        }
    return wire


def _per_class_counts(requested: int, unroutable: int) -> dict[str, int]:
    return {
        "requestedTrips": requested,
        "routedTrips": requested - unroutable,
        "unroutableTrips": unroutable,
    }


@st.composite
def result_manifests(draw: st.DrawFn) -> dict[str, Any]:
    """A ``SUCCEEDED`` ``ResultManifest`` with its keys, checksums and balanced routability."""
    run_id = draw(ids("run"))
    project_id = draw(ids("prj"))
    prefix = f"projects/{project_id}/runs/{run_id}/outputs"
    metrics_key = f"{prefix}/metrics.json"
    trajectory_keys = [
        f"{prefix}/trajectories-{index + 1:04d}.json.gz" for index in range(draw(st.integers(1, 3)))
    ]
    requested = draw(st.integers(0, 500))
    unroutable = draw(st.integers(0, requested))
    by_class = {name: _per_class_counts(0, 0) for name in VEHICLE_CLASSES if name != "bus"}
    by_class["passenger"] = _per_class_counts(requested, unroutable)
    duration = draw(st.integers(60, 7200))
    wire: dict[str, Any] = {
        "schemaVersion": "1.0.0",
        "runId": run_id,
        "status": "SUCCEEDED",
        "sumoVersion": "1.20.0",
        "scenarioVersionId": draw(version_ids()),
        "networkRevisionId": draw(ids("net")),
        "demandRevisionId": draw(ids("demand")),
        "seed": draw(st.integers(0, 2_147_483_647)),
        "durationSeconds": duration,
        "runFingerprint": CHECKSUM,
        "correlationId": CORRELATION_ID,
        "labels": ["SIMULATED", "SYNTHETIC_DEMAND"],
        "metricsKey": metrics_key,
        "trajectoryKeys": trajectory_keys,
        "artifactChecksums": [
            {"s3Key": key, "checksum": CHECKSUM} for key in [metrics_key, *trajectory_keys]
        ],
        "sumoConfigChecksum": CHECKSUM,
        "routability": {
            **_per_class_counts(requested, unroutable),
            "byVehicleClass": by_class,
        },
        "teleportCount": draw(st.integers(0, 5)),
        "vehicleCounts": {
            "inserted": 130,
            "arrived": 125,
            "running": 5,
            "waiting": 0,
            "arrivedTransitBuses": 10,
        },
        "stageTimings": {
            "patchApplySeconds": 1.5,
            "rerouteSeconds": 2.5,
            "simulationSeconds": 42.0,
            "uploadSeconds": 3.0,
        },
        "candidateIdMapKey": f"{prefix}/candidate-id-map.json",
        "unroutableTripsKey": f"{prefix}/unroutable-trips.json",
    }
    # DC-44: the signal fields are optional. 0: absent; 1: `signalStateKeys: []` (exported, no
    # signalized junction); 2 to 3: one or two chunks, aligned and checksummed.
    signal_mode = draw(st.integers(0, 3))
    if signal_mode >= 1:
        count = signal_mode - 1
        keys = [f"{prefix}/signal-states-{index + 1:04d}.json.gz" for index in range(count)]
        wire["signalStateKeys"] = keys
        if count > 0:
            wire["signalStateChunks"] = [
                {
                    "chunkIndex": index + 1,
                    "startSeconds": index * duration // count,
                    "endSeconds": (index + 1) * duration // count,
                }
                for index in range(count)
            ]
            wire["artifactChecksums"] = [
                *wire["artifactChecksums"],
                *({"s3Key": key, "checksum": CHECKSUM} for key in keys),
            ]
    if draw(st.booleans()):
        wire["inputSummary"] = {
            "transitRouteCount": draw(st.integers(0, 200)),
            "signalizedJunctionCount": draw(st.integers(0, 10_000)),
        }
    return wire


@st.composite
def _signal_change_list(draw: st.DrawFn, tls_id: str, start: int, end: int) -> dict[str, Any]:
    link_count = draw(st.integers(1, 12))
    state = st.text(alphabet=CONNECTION_STATES, min_size=link_count, max_size=link_count)
    initial = draw(state)
    times = sorted(draw(st.sets(st.integers(start + 1, end), max_size=3)))
    changes: list[dict[str, Any]] = []
    previous = initial
    for t in times:
        candidate = draw(state)
        if candidate == previous:
            first = CONNECTION_STATES[
                (CONNECTION_STATES.index(candidate[0]) + 1) % len(CONNECTION_STATES)
            ]
            candidate = first + candidate[1:]
        changes.append({"t": t, "state": candidate})
        previous = candidate
    return {"tlsId": tls_id, "linkCount": link_count, "initial": initial, "changes": changes}


@st.composite
def signal_state_chunks(draw: st.DrawFn) -> dict[str, Any]:
    """A ``SignalStateChunk`` obeying Requirements 5.2 and 5.3 (DC-44): ``start < end``, distinct
    ``tlsId``, state strings of ``linkCount`` link-state characters, no repeated state and
    strictly increasing change times inside ``(startSeconds, endSeconds]``."""
    start = draw(st.integers(0, 40_000))
    end = start + draw(st.integers(1, 600))
    count = draw(st.integers(0, 3))
    return {
        "schemaVersion": "1.0.0",
        "runId": draw(ids("run")),
        "networkRevisionId": draw(ids("net")),
        "chunkIndex": draw(st.integers(1, 100)),
        "startSeconds": start,
        "endSeconds": end,
        "signals": [draw(_signal_change_list(f"J{index}", start, end)) for index in range(count)],
    }


def expected_outcome(delta: float, better_direction: str) -> str:
    """The ``outcome`` a delta must carry: the sign of ``delta`` against ``betterDirection``."""
    if delta == 0:
        return "UNCHANGED"
    if (delta < 0 and better_direction == "LOWER") or (delta > 0 and better_direction == "HIGHER"):
        return "IMPROVED"
    return "REGRESSED"


def _half(max_value: int = 20000) -> st.SearchStrategy[float]:
    """Multiples of 0.5, so every delta is exact in binary floating point."""
    return st.integers(0, max_value).map(lambda n: n / 2)


@st.composite
def _delta(draw: st.DrawFn, run_id: str, metric: str) -> dict[str, Any]:
    baseline = draw(_half())
    candidate = draw(_half())
    delta = candidate - baseline
    better = BETTER_DIRECTION[metric]
    entry: dict[str, Any] = {
        "candidateRunId": run_id,
        "metric": metric,
        "unit": METRIC_UNITS[metric],
        "baseline": baseline,
        "candidate": candidate,
        "delta": delta,
        "betterDirection": better,
        "outcome": expected_outcome(delta, better),
    }
    if baseline == 0:
        entry["deltaPercent"] = None
        entry["deltaPercentReason"] = "ZERO_BASELINE"
    else:
        entry["deltaPercent"] = (delta / baseline) * 100
    return entry


@st.composite
def comparison_results(
    draw: st.DrawFn, comparable: bool | None = None, kind: str | None = None
) -> dict[str, Any]:
    """A ``ComparisonResult``. ``comparable`` and ``kind`` pin those choices when given.

    A comparable result carries computed deltas and no mismatches; an incomparable one
    carries mismatches and no deltas, as the comparison tool produces them.
    """
    is_comparable = draw(st.booleans()) if comparable is None else comparable
    comparison_kind = draw(st.sampled_from(("STREET_CHANGE", "DEMAND"))) if kind is None else kind
    count = draw(st.integers(1, MAX_COMPARISON_RUNS))
    baseline = draw(ids("run"))
    candidates = draw(
        st.lists(
            ids("run").filter(lambda run_id: run_id != baseline),
            min_size=count,
            max_size=count,
            unique=True,
        )
    )
    network = draw(ids("net"))
    demand = draw(ids("demand"))
    seed = draw(st.integers(0, 2_147_483_647))
    duration = draw(st.integers(60, 7200))
    provenance: list[dict[str, Any]] = []
    for index, run_id in enumerate([baseline, *candidates]):
        varies = not is_comparable and index > 0
        provenance.append(
            {
                "runId": run_id,
                "role": "BASELINE" if index == 0 else "CANDIDATE",
                "scenarioId": "scn-zonario01",
                "scenarioVersionId": f"v{index + 1:06d}",
                "resultManifestS3Key": f"projects/prj-t/runs/{run_id}/result-manifest.json",
                "metricsKey": f"projects/prj-t/runs/{run_id}/metrics.json",
                "metricsChecksum": "sha256:" + f"{index:064x}",
                "runFingerprint": "sha256:" + f"{index + 100:064x}",
                "networkRevisionId": network,
                "demandRevisionId": draw(ids("demand")) if varies else demand,
                "seed": (seed - 1 if seed > 0 else 1) if varies and index == 1 else seed,
                "durationSeconds": duration,
                "sumoVersion": "1.20.0",
            }
        )
    deltas: list[dict[str, Any]] = []
    mismatches: list[dict[str, Any]] = []
    if is_comparable:
        for run_id in candidates:
            for metric in draw(st.lists(st.sampled_from(D02_METRICS), unique=True, max_size=5)):
                deltas.append(draw(_delta(run_id, metric)))
    else:
        for _ in range(draw(st.integers(1, 3))):
            mismatches.append(
                {
                    "runId": draw(st.sampled_from(candidates)),
                    "field": draw(st.sampled_from(_MISMATCH_FIELDS)),
                    "baselineValue": draw(st.sampled_from(("1.20.0", 42, "net-a"))),
                    "candidateValue": draw(st.sampled_from(("1.21.0", 43, "net-b"))),
                }
            )
    disclosures: list[dict[str, Any]] = []
    for run_id in draw(st.lists(st.sampled_from(candidates), unique=True, max_size=4)):
        base_unroutable = draw(st.integers(0, 50))
        cand_unroutable = draw(st.integers(0, 50))
        disclosures.append(
            {
                "code": "UNROUTABLE_TRIPS_DIFFER",
                "runId": run_id,
                "baseline": _per_class_counts(100, base_unroutable),
                "candidate": _per_class_counts(100, cand_unroutable),
            }
        )
    wire: dict[str, Any] = {
        "schemaVersion": "1.0.0",
        "comparisonId": draw(ids("cmp")),
        "projectId": "prj-tijuana",
        "comparisonKind": comparison_kind,
        "baselineRunId": baseline,
        "comparisonRunIds": candidates,
        "comparable": is_comparable,
        "mismatches": mismatches,
        "deltas": deltas,
        "disclosures": disclosures,
        "limitations": [{"code": "SINGLE_SEED", "seed": seed}] if draw(st.booleans()) else [],
        "provenance": provenance,
        "labels": ["SIMULATED", "SYNTHETIC_DEMAND"],
        "correlationId": CORRELATION_ID,
        "createdAt": TIMESTAMP,
    }
    if comparison_kind == "DEMAND":
        wire["demandTotals"] = [
            {
                "runId": entry["runId"],
                "demandRevisionId": entry["demandRevisionId"],
                "zoneSetRevisionId": "zones-zonario01",
                "manifestS3Key": f"projects/prj-t/demand/{entry['demandRevisionId']}/manifest.json",
                "manifestChecksum": "sha256:" + f"{200 + position:064x}",
                "odTotalsByVehicleClass": {
                    "passenger": 500,
                    "taxi": 40,
                    "motorcycle": 30,
                    "delivery": 20,
                    "truck": 10,
                    "trailer": 5,
                    "coach": 3,
                    "bicycle": 60,
                },
            }
            for position, entry in enumerate(provenance)
        ]
    return wire
