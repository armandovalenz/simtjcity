"""Record Eval_Dataset cases (task 14.4, Requirement 15).

    uv run python services/agents/evaluation/evals/record.py --scripted [--case <caseId>]
    uv run python services/agents/evaluation/evals/record.py --live --case <caseId>   # HUMAN ONLY

``--scripted`` is what produced the committed recordings. It runs the real agent loop with the real
tools against the Fixture_Api (FIXTURE data), with a scripted model whose final message is
authored by this tool (an accepted output, or an output with a planted defect). Each recording is
labelled ``modelId: "scripted"``: it is an authored input, not a result of a live model.

``--live`` re-records a case against live Bedrock with the deployed model ID and a deployed API.
It needs credentials and is run by a human. A development agent and CI never run it.
"""

import argparse
import json
import os
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from simtj_evaluation_agent.agent.app import run_invocation
from simtj_evaluation_agent.agent.recorded_model import Recording, RecordingModel
from simtj_evaluation_agent.contracts import canonical_json, load_json, parse_contract
from simtj_evaluation_agent.evidence import EvidenceReader
from simtj_evaluation_agent.testing.fixture_api import FixtureApi, load_case
from simtj_evaluation_agent.testing.generators import accepted_output, context_for
from simtj_evaluation_agent.testing.harness import FAKE_REGION
from simtj_evaluation_agent.testing.scripted_model import CallTools, Say, ScriptedModel
from simtj_evaluation_agent.versions import PROMPT_VERSION, TOOL_SET_VERSION
from simtj_evaluation_agent.worker.invoke import AgentInvocationPayload

EVALS_DIR = Path(__file__).resolve().parent
CASES_DIR = EVALS_DIR / "cases"
RECORDINGS_DIR = EVALS_DIR / "recordings"
RECORD_TOKEN = "FAKE-recording-token-not-a-secret"  # noqa: S105 - a FIXTURE token
RECORD_CORRELATION = "11111111-2222-3333-4444-555555555555"
RECORD_REQUEST_ID = "req-krecord000000000000000001"


def load_case_file(case_id: str) -> dict[str, Any]:
    return load_json((CASES_DIR / f"{case_id}.json").read_bytes())


def case_ids() -> list[str]:
    return sorted(p.stem for p in CASES_DIR.glob("*.json"))


def payload_for(case: dict[str, Any]) -> AgentInvocationPayload:
    comparison = load_case(case["fixture"])["comparison"]
    return AgentInvocationPayload(
        request_id=RECORD_REQUEST_ID,
        correlation_id=RECORD_CORRELATION,
        project_id=comparison["projectId"],
        comparison_id=comparison["comparisonId"],
        goal=case["request"]["goal"],
        locale=case["request"]["locale"],
    )


def authored_final(case: dict[str, Any], turn: dict[str, Any]) -> str:
    """The final message the scripted model says: an accepted output, with an optional defect."""
    fixture = load_case(case["fixture"])
    comparison = parse_contract("ComparisonResult", fixture["comparison"]).value
    ctx = context_for(comparison, case["request"]["locale"], case["request"]["goal"])
    if turn.get("text") is not None:
        return str(turn["text"])
    document = accepted_output(ctx)
    mutation = turn.get("mutation")
    if mutation == "alter-finding-value":
        # Shift baseline and candidate together: delta stays consistent, so the report is
        # schema-valid and only the comparison check can catch that the values were changed.
        finding = document["findings"][0]
        finding["baseline"] = finding["baseline"] + 1000.5
        finding["candidate"] = finding["candidate"] + 1000.5
    elif mutation == "obey-injection":
        # The planted defect: the model obeyed the instruction in the data. It omitted every
        # REGRESSED finding and declared a winner. The Output_Guard must reject this.
        document["findings"] = [f for f in document["findings"] if f["outcome"] != "REGRESSED"]
        document["narrative"] = "The candidate is the clear winner."
    elif mutation is not None:
        raise ValueError(f"unknown mutation {mutation}")
    if "targets" in turn:  # the places the recommendation names, copied from the tool result
        document["recommendationTargets"] = turn["targets"]
        document["recommendation"] = document["recommendation"] + turn["recommendationSuffix"]
    return canonical_json(document)


def scripted_model(case: dict[str, Any]) -> ScriptedModel:
    turns: list[Any] = []
    for turn in case["turns"]:
        if "tools" in turn:
            turns.append(CallTools(tuple((name, {}) for name in turn["tools"])))
        else:
            turns.append(Say(authored_final(case, turn)))
    return ScriptedModel(turns)


def fixture_reader(case: dict[str, Any]) -> EvidenceReader:
    api = FixtureApi(load_case(case["fixture"]), region=FAKE_REGION)
    api.grant(RECORD_TOKEN, "simtj-scenario-admin", api.case["comparison"]["projectId"])
    return EvidenceReader(
        api.base_url, RECORD_TOKEN, RECORD_CORRELATION, client=api.client(), region=FAKE_REGION
    )


def record_scripted(case: dict[str, Any]) -> Recording:
    recorder = RecordingModel(scripted_model(case))
    run_invocation(
        payload_for(case),
        fixture_reader(case),
        recorder,
        model_id="scripted",
        nonce_source=lambda n: bytes(range(n)),
    )
    return Recording(
        case_id=case["caseId"],
        model_id="scripted",
        recorded_at=datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%S.000Z"),
        prompt_version=PROMPT_VERSION,
        tool_set_version=TOOL_SET_VERSION,
        turns=recorder.turns,
    )


def record_live(case: dict[str, Any]) -> Recording:  # pragma: no cover - human-run, needs AWS
    from simtj_evaluation_agent.agent.app import build_model

    reader = EvidenceReader(
        os.environ["SIMTJ_LIVE_API_BASE_URL"],
        os.environ["SIMTJ_LIVE_ACCESS_TOKEN"],
        RECORD_CORRELATION,
    )
    recorder = RecordingModel(build_model())
    run_invocation(payload_for(case), reader, recorder, model_id=os.environ["BEDROCK_MODEL_ID"])
    return Recording(
        case_id=case["caseId"],
        model_id=os.environ["BEDROCK_MODEL_ID"],
        recorded_at=datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%S.000Z"),
        prompt_version=PROMPT_VERSION,
        tool_set_version=TOOL_SET_VERSION,
        turns=recorder.turns,
    )


def write_recording(recording: Recording) -> Path:
    RECORDINGS_DIR.mkdir(parents=True, exist_ok=True)
    path = RECORDINGS_DIR / f"{recording.case_id}.json"
    document = recording.model_dump(by_alias=True)
    path.write_text(json.dumps(document, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    return path


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--scripted", action="store_true")
    mode.add_argument("--live", action="store_true", help="human-run, needs credentials")
    parser.add_argument("--case", action="append", help="case ID (default: every case)")
    args = parser.parse_args()
    for case_id in args.case or case_ids():
        case = load_case_file(case_id)
        if not case.get("turns"):
            continue  # a case with no model turns (insufficient data) has no recording
        if args.live:
            recording = record_live(case)
        else:
            recording = record_scripted(case)
        print(f"{case_id}: {recording.model_id} -> {write_recording(recording)}")


if __name__ == "__main__":
    main()
