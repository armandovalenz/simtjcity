"""Planning_Worker <-> Planning_Agent runtime boundary (design "Planning_Worker" step 3, PA-1).

Internal models (not contracts): ``WorkerEvent`` (API -> worker), ``AgentInvocationPayload``
(worker -> runtime, exactly the fields of 1.10) and ``AgentInvocationResponse`` (runtime ->
worker). They cross only modules of this one Python package.

The caller's access token never enters the payload (1.10, PA-1). ``BotoRuntimeInvoker`` adds it
as the allowlisted header ``X-Amzn-Bedrock-AgentCore-Runtime-Custom-Simtj-Access-Token`` in a
botocore ``before-sign`` handler, and it is the only module that creates a
``bedrock-agentcore`` client (1.9).

``BotoRuntimeInvoker`` is the ``live`` path. The test suite exercises it only through
``botocore.stub.Stubber``; it never reaches AgentCore.
"""

from collections.abc import Callable, Mapping
from typing import Any, Final, Literal, Protocol

from pydantic import BaseModel, ConfigDict, Field
from simtj_contracts import load_json

from simtj_planning_agent.api.models import PlanningRequestItem
from simtj_planning_agent.tools.ledger import ToolLedger

TOKEN_HEADER: Final = "X-Amzn-Bedrock-AgentCore-Runtime-Custom-Simtj-Access-Token"
MIN_SESSION_ID_LENGTH: Final = 33  # AgentCore runtimeSessionId minimum

type AttemptCategory = Literal[
    "OUTPUT", "TOOL_LIMIT", "TOKEN_LIMIT", "ATTEMPT_TIMEOUT", "THROTTLED", "MODEL_ERROR"
]


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True, frozen=True)


class WorkerEvent(_Strict):
    """The asynchronous event from the Planning_API. The note lives only here (A-07)."""

    request_id: str = Field(alias="requestId")
    project_id: str = Field(alias="projectId")
    access_token: str = Field(alias="accessToken", repr=False)
    note: str | None = None
    source_request_id: str | None = Field(alias="sourceRequestId", default=None)


class AgentInvocationPayload(_Strict):
    """Exactly the fields of Requirement 1.10, from the stored item (14.2). No token."""

    request_id: str = Field(alias="requestId")
    correlation_id: str = Field(alias="correlationId")
    project_id: str = Field(alias="projectId")
    area_id: str = Field(alias="areaId")
    scenario_id: str = Field(alias="scenarioId")
    source_scenario_version_id: str = Field(alias="sourceScenarioVersionId")
    base_network_revision_id: str = Field(alias="baseNetworkRevisionId")
    demand_revision_id: str = Field(alias="demandRevisionId")
    goal: str
    locale: Literal["es-MX", "en-US"]
    note: str | None = None

    def wire(self) -> dict[str, Any]:
        return self.model_dump(by_alias=True, exclude_none=True)


class Usage(_Strict):
    input_tokens: int = Field(alias="inputTokens", ge=0)
    output_tokens: int = Field(alias="outputTokens", ge=0)


class AgentInvocationResponse(_Strict):
    """What one runtime attempt returns. ``raw_output`` is never logged or stored."""

    outcome: AttemptCategory
    raw_output: str | None = Field(alias="rawOutput", default=None, repr=False)
    tool_ledger: dict[str, Any] = Field(alias="toolLedger")
    usage: Usage
    model_id: str = Field(alias="modelId")
    prompt_version: str = Field(alias="promptVersion")
    tool_set_version: str = Field(alias="toolSetVersion")
    agent_latency_ms: int = Field(alias="agentLatencyMs", ge=0)

    def ledger(self) -> ToolLedger:
        return ToolLedger.from_wire(self.tool_ledger)


def build_agent_payload(item: PlanningRequestItem, note: str | None) -> AgentInvocationPayload:
    """The payload from stored data only: the version's revisions and the stored locale."""
    return AgentInvocationPayload(
        requestId=item.request_id,
        correlationId=item.correlation_id,
        projectId=item.project_id,
        areaId=item.area_id,
        scenarioId=item.scenario_id,
        sourceScenarioVersionId=item.source_scenario_version_id,
        baseNetworkRevisionId=item.base_network_revision_id,
        demandRevisionId=item.demand_revision_id,
        goal=item.goal,
        locale=item.locale,
        note=note if note else None,
    )


def session_id(request_id: str, attempt: int) -> str:
    """A fresh runtime session per attempt, so attempt 2 shares no conversation (6.3)."""
    value = f"{request_id}::attempt-{attempt}"
    if len(value) < MIN_SESSION_ID_LENGTH:
        raise ValueError("request id too short for an AgentCore session id")
    return value


class RuntimeAttemptFailed(Exception):
    """An attempt that produced no runtime response. ``category`` names the failure."""

    def __init__(self, category: AttemptCategory) -> None:
        super().__init__(category)
        self.category: AttemptCategory = category


class RuntimeInvoker(Protocol):
    def invoke(
        self,
        payload: AgentInvocationPayload,
        access_token: str,
        session: str,
        timeout_seconds: float,
    ) -> AgentInvocationResponse: ...


def parse_response(raw: bytes) -> AgentInvocationResponse:
    """Parse the runtime's JSON body; anything malformed is a ``MODEL_ERROR`` attempt."""
    try:
        return AgentInvocationResponse.model_validate(load_json(raw))
    except ValueError as error:
        raise RuntimeAttemptFailed("MODEL_ERROR") from error


_THROTTLE_CODES: Final = frozenset({"ThrottlingException", "ServiceQuotaExceededException"})


def classify_client_error(code: str) -> AttemptCategory:
    return "THROTTLED" if code in _THROTTLE_CODES else "MODEL_ERROR"


class BotoRuntimeInvoker:
    """``InvokeAgentRuntime`` with the token in a signed header (``live`` path).

    ``client_factory(read_timeout)`` returns a ``bedrock-agentcore`` client; one client per
    attempt carries that attempt's read timeout and no botocore retry (the worker owns retries).
    """

    def __init__(self, client_factory: Callable[[float], Any], runtime_arn: str) -> None:
        self._factory = client_factory
        self._arn = runtime_arn

    def invoke(
        self,
        payload: AgentInvocationPayload,
        access_token: str,
        session: str,
        timeout_seconds: float,
    ) -> AgentInvocationResponse:
        from botocore.exceptions import ClientError, ConnectTimeoutError, ReadTimeoutError

        client = self._factory(timeout_seconds)

        def _add_token(request: Any, **_: Any) -> None:
            request.headers[TOKEN_HEADER] = access_token

        client.meta.events.register("before-sign.bedrock-agentcore.InvokeAgentRuntime", _add_token)
        body = _json_bytes(payload.wire())
        try:
            response = client.invoke_agent_runtime(
                agentRuntimeArn=self._arn,
                runtimeSessionId=session,
                contentType="application/json",
                accept="application/json",
                payload=body,
            )
            raw = response["response"].read()
        except (ReadTimeoutError, ConnectTimeoutError) as error:
            raise RuntimeAttemptFailed("ATTEMPT_TIMEOUT") from error
        except ClientError as error:
            code = str(error.response.get("Error", {}).get("Code", ""))
            raise RuntimeAttemptFailed(classify_client_error(code)) from error
        return parse_response(raw)


def _json_bytes(value: Mapping[str, Any]) -> bytes:
    import json

    return json.dumps(dict(value), ensure_ascii=False, separators=(",", ":")).encode("utf-8")


def default_client_factory(read_timeout: float) -> Any:  # pragma: no cover - live path only
    """A ``bedrock-agentcore`` client with the attempt's read timeout; region from the env."""
    import boto3
    from botocore.config import Config

    config = Config(
        read_timeout=max(1, int(read_timeout)),
        connect_timeout=5,
        retries={"max_attempts": 1, "mode": "standard"},
    )
    return boto3.client("bedrock-agentcore", config=config)
