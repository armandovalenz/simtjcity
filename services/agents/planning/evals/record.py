"""Build Recorded_Model recordings for the Eval_Dataset (task 12.3; Requirements 13.1, 13.2).

    uv run python services/agents/planning/evals/record.py --scripted [caseId ...]
    uv run python services/agents/planning/evals/record.py --live caseId      # human-run only

``--scripted`` runs the real Strands loop with the real tools against the Fixture_Api (an
in-process FAKE of the read APIs over the committed Zona Río fixture), driven by the authored
model turns in ``evals/cases/<caseId>.json``. The model is SYNTHETIC: the recording's
``modelId`` is ``scripted``. It records each turn's normalized ``requestHash`` so CI replays it.

``--live`` re-records a case against live Bedrock with the deployed model ID. It needs AWS
credentials and ``SIMTJ_LIVE_AGENT_TESTS=1``; it is run by a human, never by a development
agent and never in CI. The tool reads still go to the Fixture_Api, so only the model is live.
"""

import argparse
import os
import sys
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from simtj_contracts import load_json

from simtj_planning_agent.agent.app import run_attempt
from simtj_planning_agent.agent.prompts import PROMPT_VERSION
from simtj_planning_agent.agent.recorded_model import Recording, RecordingModel
from simtj_planning_agent.testing.eval_support import (
    CASES_DIR,
    RECORDINGS_DIR,
    case_payload,
    eval_fixture_api,
    write_json,
)
from simtj_planning_agent.testing.runtime_support import fixed_bytes, fixture_client_factory
from simtj_planning_agent.testing.scripted_model import ScriptedModel
from simtj_planning_agent.tools.toolset import TOOL_SET_VERSION

EVALS_DIR = Path(__file__).resolve().parent


def _cases(ids: list[str]) -> list[dict[str, Any]]:
    paths = [CASES_DIR / f"{i}.json" for i in ids] if ids else sorted(CASES_DIR.glob("*.json"))
    return [load_json(p.read_bytes()) for p in paths]


def record(case: dict[str, Any], model: Any, model_id: str, mode: str) -> Recording:
    api, token = eval_fixture_api()
    recorder = RecordingModel(model)
    run_attempt(
        case_payload(case),
        token,
        model=recorder,
        model_id=model_id,
        client_factory=fixture_client_factory(api),
        random_bytes=fixed_bytes(),
    )
    return Recording(
        case_id=case["caseId"],
        model_id=model_id,
        recorded_at=datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
        prompt_version=PROMPT_VERSION,
        tool_set_version=TOOL_SET_VERSION,
        mode=mode,
        turns=recorder.turns,
    )


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--scripted", action="store_true")
    mode.add_argument("--live", action="store_true")
    parser.add_argument("cases", nargs="*")
    args = parser.parse_args(argv)
    if args.live:  # pragma: no cover - human-run only, needs credentials
        if os.environ.get("SIMTJ_LIVE_AGENT_TESTS") != "1":
            print("refusing --live: set SIMTJ_LIVE_AGENT_TESTS=1 (human-run only)")
            return 2
        from simtj_planning_agent.agent.app import bedrock_model, model_id_from_env

        model_id = model_id_from_env()
        for case in _cases(args.cases):
            recording = record(case, bedrock_model(), model_id, "live")
            write_json(RECORDINGS_DIR / f"{case['caseId']}.json", recording.to_wire())
            print(f"recorded LIVE {case['caseId']} with {model_id}")
        return 0
    for case in _cases(args.cases):
        if case.get("turns") is None:
            print(f"skip {case['caseId']}: no authored turns (live-only case)")
            continue
        recording = record(case, ScriptedModel(case["turns"]), "scripted", "scripted")
        write_json(RECORDINGS_DIR / f"{case['caseId']}.json", recording.to_wire())
        print(f"recorded scripted {case['caseId']} ({len(recording.turns)} turns)")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
