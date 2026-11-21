"""Support for the Eval_Dataset suites: the REAL API, worker and agent runtime in one process.

LABEL: the model is a Recorded_Model replaying authored (``scripted``) or captured turns, the data
is FIXTURE, and the stores are in-memory FAKES. Nothing here calls Bedrock, AgentCore or AWS.
"""

from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from simtj_evaluation_agent.agent.app import run_invocation
from simtj_evaluation_agent.agent.recorded_model import RecordedModel, Recording
from simtj_evaluation_agent.contracts import load_json
from simtj_evaluation_agent.evidence import EvidenceReader
from simtj_evaluation_agent.testing.fixture_api import EVALS_DIR
from simtj_evaluation_agent.testing.harness import (
    FAKE_REGION,
    SCENARIO_ADMIN,
    ApiWorld,
    WorkerWorld,
    create_body,
)
from simtj_evaluation_agent.worker.deps import WorkerConfig
from simtj_evaluation_agent.worker.invoke import AgentInvocationPayload, AgentInvocationResponse

CASES_DIR = EVALS_DIR / "cases"
RECORDINGS_DIR = EVALS_DIR / "recordings"
RECORDED_MODE_LINE = "recorded model, not a live model"


def case_ids() -> list[str]:
    return sorted(p.stem for p in CASES_DIR.glob("*.json"))


def load_case_file(case_id: str) -> dict[str, Any]:
    return load_json((CASES_DIR / f"{case_id}.json").read_bytes())


def load_recording(case_id: str) -> Recording | None:
    path = RECORDINGS_DIR / f"{case_id}.json"
    if not path.is_file():
        return None
    return Recording.model_validate(load_json(path.read_bytes()))


class InProcessRuntimeInvoker:
    """Stands in for ``InvokeAgentRuntime``: runs ``agent.app.run_invocation`` in this process.

    Every call builds a fresh ``RecordedModel`` (a new session), so attempt 2 replays the same
    turns. The caller's token reaches the evidence reader exactly as the header would.
    """

    def __init__(
        self,
        world: WorkerWorld,
        model_factory: Callable[[], Any],
        model_id: str,
        hook: Callable[[AgentInvocationPayload], None] | None = None,
    ) -> None:
        self._world = world
        self._model_factory = model_factory
        self._model_id = model_id
        self._hook = hook
        self.calls: list[dict[str, Any]] = []
        self.responses: list[AgentInvocationResponse] = []
        self.models: list[Any] = []

    def invoke(
        self,
        payload: AgentInvocationPayload,
        access_token: str,
        *,
        session_id: str,
        timeout_seconds: float,
    ) -> AgentInvocationResponse:
        self.calls.append(
            {
                "payload": payload,
                "accessToken": access_token,
                "sessionId": session_id,
                "timeoutSeconds": timeout_seconds,
            }
        )
        if self._hook is not None:
            self._hook(payload)
        api = self._world.api
        reader = EvidenceReader(
            api.base_url,
            access_token,
            payload.correlation_id,
            client=api.client(),
            region=FAKE_REGION,
        )
        model = self._model_factory()
        self.models.append(model)
        response = run_invocation(payload, reader, model, model_id=self._model_id)
        self.responses.append(response)
        return response


@dataclass
class CaseRun:
    case: dict[str, Any]
    world: WorkerWorld
    api: ApiWorld
    runtime: InProcessRuntimeInvoker
    request_id: str
    admission: tuple[int, dict[str, Any]]

    def item(self) -> dict[str, Any]:
        return self.world.item(self.request_id)

    def view(self) -> dict[str, Any]:
        status, body = self.api.get(self.request_id, project_id=self.world.project_id)
        assert status == 200, body
        return body


def run_case(
    case_id: str, strict_inputs: bool = True, correlation_id: str | None = None
) -> CaseRun:
    """Admit through the real API handler, run the real worker, return everything to assert on."""
    case = load_case_file(case_id)
    recording = load_recording(case_id)
    world = WorkerWorld(case_name=case["fixture"], role=SCENARIO_ADMIN)
    model_id = recording.model_id if recording else "none"
    world.config = WorkerConfig(
        model_id, world.config.prompt_version, world.config.tool_set_version
    )
    api = ApiWorld(store=world.store, artifacts=world.artifacts, ids=world.ids)
    api.store.seed_comparison_pointer(world.comparison_id, world.project_id)
    runtime = InProcessRuntimeInvoker(
        world,
        (lambda: RecordedModel(recording, strict_inputs)) if recording else (lambda: None),
        model_id,
    )
    world.runtime = runtime  # type: ignore[assignment]
    request = case["request"]
    body = create_body(comparisonId=world.comparison_id, locale=request["locale"])
    if request["goal"]:
        body["goal"] = request["goal"]
    headers = {"x-correlation-id": correlation_id} if correlation_id else None
    status, accepted = api.post(body, project_id=world.project_id, extra_headers=headers)
    assert status == 202, accepted
    event = api.worker.events[0]
    from simtj_evaluation_agent.worker.handler import handle

    handle(event, world.deps())
    return CaseRun(case, world, api, runtime, accepted["requestId"], (status, accepted))


def assert_report_follows_comparison(report: dict[str, Any], comparison: Any) -> None:
    """The 15.3 rules every accepted report satisfies, shared by the recorded and live suites."""
    from simtj_evaluation_agent.contracts import check_report_against_comparison, parse_contract
    from simtj_evaluation_agent.guard.limitations import required_limitations

    parsed = parse_contract("EvaluationReport", report)
    assert parsed.ok, parsed.issues
    assert check_report_against_comparison(parsed.value, comparison) is None
    assert report["numericDeltasSource"] == "computed-tool"
    assert report["numericDeltasRef"] == comparison.comparison_id
    for finding in report["findings"]:
        assert finding["evidenceRunIds"] == [comparison.baseline_run_id, finding["candidateRunId"]]
    required = list(required_limitations(comparison))
    assert report["limitations"][: len(required)] == required
