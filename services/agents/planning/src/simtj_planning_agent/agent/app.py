"""AgentCore entrypoint of the Planning_Agent (design "Planning_Agent runtime").

``run_attempt`` is the whole attempt: strict payload parse, toolset bound to the payload scope
and the caller token, a Strands ``Agent`` with exactly the four tools, the Budget_Hook and the
system prompt, then ``extract_final_json`` with no repair (PA-17). It returns the
``AgentInvocationResponse`` the worker guards. The model is injected: ``BedrockModel`` in a
deployed runtime (the ``live`` path, never run by the test suite) and the Recorded_Model or a
SYNTHETIC scripted model in tests.

Nothing here logs the payload, note, prompt, tool results or model output (7.2), and no
OpenTelemetry exporter is configured (PA-14).
"""

import os
import time
import uuid
from collections.abc import Callable
from typing import Any, Final

from simtj_contracts import load_json
from strands import Agent
from strands.models import Model
from strands.tools.executors import SequentialToolExecutor

from simtj_planning_agent.agent.budget import BudgetExceeded, BudgetTracker
from simtj_planning_agent.agent.budget_hook import BudgetHook
from simtj_planning_agent.agent.prompts import (
    PROMPT_VERSION,
    build_user_message,
    load_system_prompt,
)
from simtj_planning_agent.agent.untrusted import new_nonce
from simtj_planning_agent.logging import configure_stdout_logger, configure_third_party_loggers
from simtj_planning_agent.tools.ledger import ToolLedger
from simtj_planning_agent.tools.simtj_client import SimtjReadClient
from simtj_planning_agent.tools.toolset import TOOL_SET_VERSION, BoundScope, PlanningToolset
from simtj_planning_agent.worker.invoke import AgentInvocationPayload

configure_third_party_loggers()

MODEL_ID_ENV: Final = "BEDROCK_MODEL_ID"
MAX_OUTPUT_TOKENS: Final = 4096


class ModelConfigError(RuntimeError):
    """``BEDROCK_MODEL_ID`` is not set; the runtime refuses to start without it (8.4)."""


def bedrock_model() -> Model:  # pragma: no cover - live path only, never run by tests
    """The deployed model. The ID comes only from the environment (8.4)."""
    from strands.models import BedrockModel

    model_id = os.environ.get(MODEL_ID_ENV)
    if not model_id:
        raise ModelConfigError(f"{MODEL_ID_ENV} is not set")
    return BedrockModel(model_id=model_id, temperature=0, max_tokens=MAX_OUTPUT_TOKENS)


def model_id_from_env() -> str:
    """The configured model ID; a missing variable fails the build (8.4)."""
    model_id = os.environ.get(MODEL_ID_ENV)
    if not model_id:
        raise ModelConfigError(f"{MODEL_ID_ENV} is not set")
    return model_id


def build_agent(model: Model, toolset: PlanningToolset, budget: BudgetHook) -> Agent:
    """Exactly the four tools from code; no MCP client and no tool loading (2.1, 11.2).

    ``retry_strategy=None`` turns off Strands' own model retries (its default is six attempts
    with up to 240 s of back-off, checked on 1.64.0): the worker owns retries (6.2, 8.3), and
    a throttle must end the attempt as ``THROTTLED`` within the deadline. Tools run one at a
    time so the conversation, and so the Recorded_Model hash, is deterministic.
    """
    return Agent(
        model=model,
        tools=list(toolset.tools()),
        hooks=[budget],
        system_prompt=load_system_prompt(),
        callback_handler=None,
        load_tools_from_directory=False,
        retry_strategy=None,
        tool_executor=SequentialToolExecutor(),
    )


def extract_final_json(text: str | None) -> str | None:
    """The message text when it is exactly one JSON object, else ``None``. Never repaired."""
    if text is None:
        return None
    stripped = text.strip()
    if not (stripped.startswith("{") and stripped.endswith("}")):
        return None
    try:
        value = load_json(stripped)
    except ValueError:
        return None  # trailing commas, two objects, anything not strictly one object
    return stripped if isinstance(value, dict) else None


def _last_assistant_text(agent: Agent) -> str | None:
    for message in reversed(agent.messages):
        if message.get("role") == "assistant":
            parts = [block["text"] for block in message.get("content", []) if "text" in block]
            return "".join(parts) if parts else None
    return None


def _budget_reason(error: BaseException) -> str | None:
    seen: set[int] = set()
    current: BaseException | None = error
    while current is not None and id(current) not in seen:
        seen.add(id(current))
        if isinstance(current, BudgetExceeded):
            return current.reason
        current = current.__cause__ or current.__context__
    return None


def _is_recording_stale(error: BaseException) -> bool:
    current: BaseException | None = error
    while current is not None:
        if type(current).__name__ == "RecordingStale":
            return True
        current = current.__cause__ or current.__context__
    return False


def _is_throttle(error: BaseException) -> bool:
    current: BaseException | None = error
    while current is not None:
        if type(current).__name__ in ("ModelThrottledException", "ThrottlingException"):
            return True
        current = current.__cause__ or current.__context__
    return False


def run_attempt(
    payload_wire: dict[str, Any],
    access_token: str,
    *,
    model: Model,
    model_id: str,
    client_factory: Callable[[str, str, str], SimtjReadClient],
    random_bytes: Callable[[int], bytes] = os.urandom,
    monotonic: Callable[[], float] = time.monotonic,
) -> dict[str, Any]:
    """One attempt; returns the ``AgentInvocationResponse`` wire document."""
    payload = AgentInvocationPayload.model_validate(payload_wire)
    wire = payload.wire()
    started = monotonic()
    nonce = new_nonce(random_bytes)
    ledger = ToolLedger()
    client = client_factory(wire["projectId"], access_token, wire["correlationId"])
    toolset = PlanningToolset(BoundScope.from_payload(wire), client, ledger, nonce)
    tracker = BudgetTracker(started)
    agent = build_agent(model, toolset, BudgetHook(tracker, monotonic))
    outcome, raw_output = "OUTPUT", None
    try:
        agent(build_user_message(payload, nonce))
        raw_output = extract_final_json(_last_assistant_text(agent))
    except Exception as error:
        if _is_recording_stale(error):
            raise  # a stale recording is a test failure, never a model outcome
        reason = _budget_reason(error)
        if reason is not None:
            outcome = reason
        elif _is_throttle(error):
            outcome = "THROTTLED"
        else:
            outcome = "MODEL_ERROR"
    finally:
        client.close()
    return {
        "outcome": outcome,
        "rawOutput": raw_output,
        "toolLedger": ledger.to_wire(),
        "usage": {"inputTokens": tracker.input_tokens, "outputTokens": tracker.output_tokens},
        "modelId": model_id,
        "promptVersion": PROMPT_VERSION,
        "toolSetVersion": TOOL_SET_VERSION,
        "agentLatencyMs": max(0, int((monotonic() - started) * 1000)),
    }


# --------------------------------------------------------------------------- AgentCore wiring


def _live_client_factory() -> Callable[[str, str, str], SimtjReadClient]:  # pragma: no cover
    """The SSM read of the API base URL is the only boto3 use under agent/ and tools/."""
    import boto3

    from simtj_planning_agent.tools.simtj_client import load_api_base_url

    region = os.environ["AWS_REGION"]
    base = load_api_base_url(boto3.client("ssm"), os.environ["SIMTJ_ENV_NAME"])

    def factory(_project_id: str, token: str, correlation_id: str) -> SimtjReadClient:
        return SimtjReadClient(base, token, correlation_id, region)

    return factory


def create_app() -> Any:  # pragma: no cover - live path only, never run by tests
    from bedrock_agentcore.runtime import BedrockAgentCoreApp

    from simtj_planning_agent.tools.simtj_client import access_token_from_context

    configure_stdout_logger()  # without a handler the INFO lines of simtj.planning go nowhere
    app = BedrockAgentCoreApp()
    model_id = model_id_from_env()
    # Fail fast at startup (deploy health) when the packaged wording list is missing, rather
    # than on the first proposal (gap A-14). Raises WordingListUnavailable; nothing is guessed.
    from simtj_planning_agent.guard.wording import CausalWordingList

    CausalWordingList.load()
    client_factory = _live_client_factory()
    # The AI Helper shares this runtime: a payload with operation "helper.*" is a chat or memory
    # call (helper/entrypoint.py); every other payload is a planning attempt, unchanged.
    from simtj_planning_agent.helper.chat import IdempotencyCache
    from simtj_planning_agent.helper.config import GuardrailConfigError
    from simtj_planning_agent.helper.entrypoint import (
        build_live_deps,
        helper_unavailable,
        invoke_helper,
        is_helper_invocation,
    )
    from simtj_planning_agent.logging import log_event

    try:
        helper_deps: Any = build_live_deps()
    except GuardrailConfigError as error:
        # Fail closed: without the guardrail the Helper answers nothing. Planning is unaffected.
        log_event("helper.config.invalid", failureCategory=error.code)
        helper_deps = None
    helper_cache = IdempotencyCache()

    @app.entrypoint
    def invoke(payload: dict[str, Any], context: Any) -> dict[str, Any]:
        if is_helper_invocation(payload):
            if helper_deps is None:
                return helper_unavailable(payload, context, lambda: str(uuid.uuid4()))
            return invoke_helper(payload, context, helper_deps, helper_cache)
        token = access_token_from_context(context)
        return run_attempt(
            payload,
            token,
            model=bedrock_model(),
            model_id=model_id,
            client_factory=client_factory,
        )

    return app


if __name__ == "__main__":  # pragma: no cover - container entrypoint (live path)
    create_app().run()
