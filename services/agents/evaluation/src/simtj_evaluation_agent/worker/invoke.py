"""The worker-to-runtime boundary (task 11.3, Requirements 1.12, 1.13, 9.2, 11.3, EA-1).

``AgentInvocationPayload`` is exactly the six fields of 1.13. The caller's access token never
travels in the payload: it is added as a signed request header by a botocore ``before-sign``
handler (EA-1). This is the only module that builds a ``bedrock-agentcore`` client call.
"""

import contextlib
import uuid
from collections.abc import Callable
from typing import Any, Final, Literal, Protocol

from botocore.exceptions import ClientError, ConnectTimeoutError, ReadTimeoutError
from pydantic import Field

from simtj_evaluation_agent.contracts import canonical_json, load_json
from simtj_evaluation_agent.items import EvaluationRequestItem
from simtj_evaluation_agent.models import StrictModel
from simtj_evaluation_agent.tools.ledger import ToolLedger

TOKEN_HEADER: Final = "X-Amzn-Bedrock-AgentCore-Runtime-Custom-Simtj-Access-Token"
Outcome = Literal[
    "OUTPUT", "TOOL_LIMIT", "TOKEN_LIMIT", "ATTEMPT_TIMEOUT", "THROTTLED", "MODEL_ERROR"
]
_THROTTLE_CODES: Final = frozenset(
    {"ThrottlingException", "ThrottledException", "TooManyRequestsException", "RateLimitExceeded"}
)
_ATTEMPT_RESERVE_SECONDS: Final = 20.0


class WorkerEvent(StrictModel):
    """The asynchronous event: exactly these three keys."""

    request_id: str
    project_id: str
    access_token: str = Field(repr=False)


class AgentInvocationPayload(StrictModel):
    """Exactly the six allowed fields (1.13). No token, no prompt, no evidence."""

    request_id: str
    correlation_id: str
    project_id: str
    comparison_id: str
    goal: str | None
    locale: str


class Usage(StrictModel):
    input_tokens: int = 0
    output_tokens: int = 0


class AgentInvocationResponse(StrictModel):
    outcome: Outcome
    raw_output: str | None = Field(default=None, repr=False)
    tool_ledger: ToolLedger = Field(default_factory=ToolLedger)
    usage: Usage = Field(default_factory=Usage)
    model_id: str
    prompt_version: str
    tool_set_version: str
    agent_latency_ms: int = 0


def build_agent_payload(item: EvaluationRequestItem) -> AgentInvocationPayload:
    if item.comparison_id is None:
        raise ValueError("a request without a comparison has no agent payload")
    return AgentInvocationPayload(
        request_id=item.request_id,
        correlation_id=item.correlation_id,
        project_id=item.project_id,
        comparison_id=item.comparison_id,
        goal=item.goal,
        locale=item.locale,
    )


class RuntimeInvoker(Protocol):
    def invoke(
        self,
        payload: AgentInvocationPayload,
        access_token: str,
        *,
        session_id: str,
        timeout_seconds: float,
    ) -> AgentInvocationResponse: ...


def attempt_timeout_seconds(remaining_seconds: float, cap_seconds: float = 120.0) -> float:
    """``min(120, deadline − now − 20 s)``, never below one second."""
    return max(1.0, min(cap_seconds, remaining_seconds - _ATTEMPT_RESERVE_SECONDS))


def session_id_for(request_id: str, attempt: int) -> str:
    return f"{request_id}::attempt-{attempt}"


def classify_failure(error: BaseException) -> Outcome:
    """Throttling, read timeouts and service errors, as ``THROTTLED``, ``ATTEMPT_TIMEOUT``,
    ``MODEL_ERROR``."""
    if isinstance(error, ReadTimeoutError | ConnectTimeoutError | TimeoutError):
        return "ATTEMPT_TIMEOUT"
    if isinstance(error, ClientError):
        code = error.response.get("Error", {}).get("Code", "")
        status = error.response.get("ResponseMetadata", {}).get("HTTPStatusCode")
        if code in _THROTTLE_CODES or status == 429:
            return "THROTTLED"
    return "MODEL_ERROR"


def _failed(outcome: Outcome, model_id: str, prompt_version: str, tool_set_version: str):
    return AgentInvocationResponse(
        outcome=outcome,
        model_id=model_id,
        prompt_version=prompt_version,
        tool_set_version=tool_set_version,
    )


def runtime_client_factory() -> Callable[[float], Any]:
    """Builds a ``bedrock-agentcore`` client per attempt; the region comes from the environment.

    The only place in the package that creates this client (checked by ``test_static.py``).
    """
    import boto3
    from botocore.config import Config

    def build(timeout_seconds: float) -> Any:
        return boto3.client(
            "bedrock-agentcore",
            config=Config(
                read_timeout=timeout_seconds, connect_timeout=5, retries={"max_attempts": 0}
            ),
        )

    return build


class BotoRuntimeInvoker:
    """``InvokeAgentRuntime`` over SigV4. ``client_factory(timeout)`` builds a client whose read
    timeout is the attempt timeout (botocore has no per-call timeout)."""

    def __init__(
        self,
        client_factory: Callable[[float], Any],
        runtime_arn: str,
        *,
        model_id: str,
        prompt_version: str,
        tool_set_version: str,
    ) -> None:
        self._factory = client_factory
        self._arn = runtime_arn
        self._ids = (model_id, prompt_version, tool_set_version)

    def invoke(
        self,
        payload: AgentInvocationPayload,
        access_token: str,
        *,
        session_id: str,
        timeout_seconds: float,
    ) -> AgentInvocationResponse:
        client = self._factory(timeout_seconds)
        handler_id = f"simtj-token-{uuid.uuid4().hex}"

        def add_token(request: Any, **_: Any) -> None:
            request.headers.add_header(TOKEN_HEADER, access_token)

        event_name = "before-sign.bedrock-agentcore.InvokeAgentRuntime"
        client.meta.events.register(event_name, add_token, unique_id=handler_id)
        try:
            response = client.invoke_agent_runtime(
                agentRuntimeArn=self._arn,
                runtimeSessionId=session_id,
                contentType="application/json",
                accept="application/json",
                payload=canonical_json(payload.model_dump(by_alias=True)).encode("utf-8"),
            )
            raw = response["response"]
            body = raw.read() if hasattr(raw, "read") else bytes(raw)
            return AgentInvocationResponse.model_validate(load_json(body))
        except Exception as error:  # noqa: BLE001 - every failure becomes a typed outcome
            return _failed(classify_failure(error), *self._ids)
        finally:
            with contextlib.suppress(Exception):
                client.meta.events.unregister(event_name, unique_id=handler_id)
