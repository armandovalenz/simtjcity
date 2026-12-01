"""Build Recorded_Model recordings for the Helper Eval_Dataset.

    uv run python services/agents/planning/evals/helper/record.py --scripted [caseId ...]
    uv run python services/agents/planning/evals/helper/record.py --live [caseId ...]  # human only

``--scripted`` runs the real Strands loop and real Helper tools against the Fixture_Api (an
in-process FAKE of the read API over the committed Zona Río fixture) with the authored ``turns``
of each case. The model is SYNTHETIC: the recording's ``modelId`` is ``scripted``.

``--live`` sends every case to the real Bedrock model (the Helper's configured model and
guardrail, from ``HELPER_*`` environment variables) and writes live recordings plus a metrics
file, ``evals/helper/out/live-metrics-<UTC timestamp>.json`` (git-ignored). It needs AWS
credentials and ``SIMTJ_LIVE_AGENT_TESTS=1`` and is run by a human, never by a development agent
and never in CI. See ``evals/helper/README.md``. Tool reads still go to the Fixture_Api.
"""

import argparse
import os
import sys
import time
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from simtj_planning_agent.agent.recorded_model import Recording, RecordingModel
from simtj_planning_agent.helper.prompts import prompt_version
from simtj_planning_agent.helper.tools import tool_set_version
from simtj_planning_agent.testing.eval_support import write_json
from simtj_planning_agent.testing.helper_eval_support import (
    HELPER_RECORDINGS_DIR,
    helper_case_ids,
    load_helper_case,
    run_helper_case,
    scripted_model,
)

HELPER_EVALS = Path(__file__).resolve().parent


def _record(case: dict[str, Any], inner: Any, model_id: str, mode: str) -> Recording:
    recorder = RecordingModel(inner)
    run_helper_case(case, recorder)
    return Recording(
        case_id=case["caseId"],
        model_id=model_id,
        recorded_at=datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
        prompt_version=prompt_version(bool(case.get("delegation"))),
        tool_set_version=tool_set_version(bool(case.get("delegation"))),
        mode=mode,
        turns=recorder.turns,
    )


class _TimedModel:  # pragma: no cover - live only
    """Wraps a model and records latency, time to first token and token counts per turn."""

    def __init__(self, inner: Any) -> None:
        self.inner = inner
        self.samples: list[dict[str, float]] = []

    def __getattr__(self, name: str) -> Any:
        return getattr(self.inner, name)

    async def stream(self, *args: Any, **kwargs: Any) -> Any:
        started = time.perf_counter()
        first: float | None = None
        usage: dict[str, Any] = {}
        async for event in self.inner.stream(*args, **kwargs):
            if first is None and "contentBlockDelta" in event:
                first = time.perf_counter() - started
            if "metadata" in event:
                usage = event["metadata"].get("usage", {})
            yield event
        self.samples.append(
            {
                "latencySeconds": time.perf_counter() - started,
                "timeToFirstTokenSeconds": first if first is not None else -1.0,
                "inputTokens": usage.get("inputTokens", 0),
                "outputTokens": usage.get("outputTokens", 0),
            }
        )


def _live(ids: list[str]) -> int:  # pragma: no cover - human-run only, needs credentials
    if os.environ.get("SIMTJ_LIVE_AGENT_TESTS") != "1":
        print("refusing --live: set SIMTJ_LIVE_AGENT_TESTS=1 (human-run only)")
        return 2
    from strands.models import BedrockModel

    from simtj_planning_agent.helper.config import HelperConfig

    config = HelperConfig.from_env(os.environ)  # fails closed without the guardrail
    metrics: list[dict[str, Any]] = []
    for case_id in ids:
        case = load_helper_case(case_id)
        timed = _TimedModel(BedrockModel(**config.bedrock_model_kwargs()))
        started = time.perf_counter()
        recording = _record(case, timed, config.model_id, "live")
        wall = time.perf_counter() - started
        write_json(HELPER_RECORDINGS_DIR / f"{case_id}.live.json", recording.to_wire())
        metrics.append(
            {
                "caseId": case_id,
                "wallSeconds": wall,  # the whole chat turn, tools included
                "modelCalls": len(timed.samples),  # tool calls used = modelCalls - 1 (+ repair)
                "turns": timed.samples,
            }
        )
        print(f"recorded LIVE {case_id} with {config.model_id}")
    stamp = datetime.now(UTC).strftime("%Y%m%dT%H%M%SZ")
    write_json(
        HELPER_EVALS / "out" / f"live-metrics-{stamp}.json",
        {"modelId": config.model_id, "promptVersion": prompt_version(), "cases": metrics},
    )
    return 0


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--scripted", action="store_true")
    mode.add_argument("--live", action="store_true")
    parser.add_argument("cases", nargs="*")
    args = parser.parse_args(argv)
    ids = args.cases or helper_case_ids()
    if args.live:  # pragma: no cover
        return _live(ids)
    for case_id in ids:
        case = load_helper_case(case_id)
        recording = _record(case, scripted_model(case), "scripted", "scripted")
        write_json(HELPER_RECORDINGS_DIR / f"{case_id}.json", recording.to_wire())
        print(f"recorded scripted {case_id} ({len(recording.turns)} turns)")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
