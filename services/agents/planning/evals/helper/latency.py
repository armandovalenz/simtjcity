"""Local latency of a Helper proposal turn with a RECORDED model (code overhead only).

    uv run python services/agents/planning/evals/helper/latency.py [--runs N]

This measures what runs without credentials: the real chat turn, tools, reference resolution,
Computed_Change and guards over the Fixture_Api FAKE, with a model that answers instantly. It is
the cost of the code around the model on THIS machine. It says NOTHING about live model latency:
a real model adds one round trip per tool call and per reply, and the real-model p50 and p95 at
``MAX_HELPER_TOOL_CALLS`` 8 against the 25 s ``HELPER_AGENT_TIMEOUT_MS`` are NOT measured here.
That number needs ``record.py --live`` in a dev account (``evals/helper/README.md``).

Prints one JSON document: per proposal case the tool calls used and the p50, p95 and max wall
time over ``--runs`` runs, plus the cap case (seven reads and one proposal, all eight calls).
"""

import argparse
import json
import platform
import statistics
import sys
import time
from typing import Any

from simtj_planning_agent.helper.chat import MAX_HELPER_TOOL_CALLS
from simtj_planning_agent.testing.helper_eval_support import (
    SpyRecordedModel,
    helper_case_ids,
    load_helper_case,
    load_helper_recording,
    run_helper_case,
    scripted_model,
    tools_called,
)

CAP_CASE = "proposal-cap-eight-calls"  # built here, never committed as a recorded case


def _percentile(values: list[float], q: float) -> float:
    ordered = sorted(values)
    return ordered[min(len(ordered) - 1, round(q * (len(ordered) - 1)))]


def _summary(samples: list[float]) -> dict[str, float]:
    return {
        "p50Ms": round(statistics.median(samples) * 1000, 1),
        "p95Ms": round(_percentile(samples, 0.95) * 1000, 1),
        "maxMs": round(max(samples) * 1000, 1),
    }


def _cap_case() -> dict[str, Any]:
    case = load_helper_case("proposal-signal-green-en-us")
    reads = [
        {"tool": "lookup_sumo_term", "id": f"r{i}", "input": {"term": "phase"}}
        for i in range(MAX_HELPER_TOOL_CALLS - 1)
    ]
    propose = case["turns"][1]
    case["turns"] = [*reads, propose, case["turns"][2]]
    case["caseId"] = CAP_CASE
    return case


def _time(case: dict[str, Any], runs: int, model_for: Any) -> tuple[list[float], list[str]]:
    samples: list[float] = []
    calls: list[str] = []
    for _ in range(runs):
        model = model_for()
        started = time.perf_counter()
        result = run_helper_case(case, model)
        samples.append(time.perf_counter() - started)
        assert result.status == 200, result.body
        calls = tools_called(model.sent) if hasattr(model, "sent") else calls
    return samples, calls


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--runs", type=int, default=30)
    args = parser.parse_args(argv)
    report: dict[str, Any] = {
        "mode": "RECORDED model, local code overhead only, NOT a live model",
        "maxHelperToolCalls": MAX_HELPER_TOOL_CALLS,
        "runsPerCase": args.runs,
        "machine": f"{platform.system()} {platform.machine()}, Python {platform.python_version()}",
        "cases": {},
    }
    for case_id in helper_case_ids():
        case = load_helper_case(case_id)
        if case["kind"] != "proposal" or not case["expect"].get("proposal"):
            continue
        recording = load_helper_recording(case_id)
        samples, calls = _time(case, args.runs, lambda r=recording: SpyRecordedModel(r))
        report["cases"][case_id] = {"toolCalls": len(calls), **_summary(samples)}
    cap = _cap_case()
    samples, _ = _time(cap, args.runs, lambda: scripted_model(cap))
    report["cases"][CAP_CASE] = {"toolCalls": MAX_HELPER_TOOL_CALLS, **_summary(samples)}
    report["realModelLatency"] = "NOT MEASURED: needs record.py --live in a dev account"
    print(json.dumps(report, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
