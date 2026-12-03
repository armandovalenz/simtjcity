"""The AgentCore entrypoint of the Evaluation_Agent (task 13.9).

Requirements 1.13, 8.1, 10, 11.2, 12.2.

``invoke`` is what AgentCore calls. It parses the six-field payload strictly, takes the caller's
token from the allowlisted request header, binds the three read-only tools to the payload scope,
runs the Strands loop under the budget and returns the raw final message with the Tool_Ledger.
It logs no payload, prompt or output, and it never repairs or edits the model's text, with one
narrow exception: ``extract_final_json`` unwraps a single outer Markdown code fence. The deployed
Bedrock model fences its JSON reply despite the prompt (live repro on the comparable-en-us case),
and the user approved this as an MVP exception to EA-18. Nothing else is repaired. The model name
stays out of source (10.4).
"""

import os
import re
import secrets
import time
from collections.abc import Callable
from typing import Any, Final

from bedrock_agentcore.runtime import BedrockAgentCoreApp
from strands import Agent
from strands.models import BedrockModel, Model
from strands.types.exceptions import ModelThrottledException

from simtj_evaluation_agent.agent.budget import BudgetExceeded, BudgetTracker, Stop
from simtj_evaluation_agent.agent.budget_hook import BudgetHook
from simtj_evaluation_agent.agent.prompts import build_user_message, load_system_prompt
from simtj_evaluation_agent.agent.recorded_selection import (
    RECORDED_MODEL_ID,
    recorded_model_from,
)
from simtj_evaluation_agent.agent.untrusted import new_nonce
from simtj_evaluation_agent.contracts import load_json
from simtj_evaluation_agent.evidence import EvidenceReader
from simtj_evaluation_agent.limits import RUNTIME_ATTEMPT_DEADLINE_SECONDS
from simtj_evaluation_agent.logging import configure_third_party_loggers
from simtj_evaluation_agent.tools.ledger import ToolLedger
from simtj_evaluation_agent.tools.toolset import (
    BoundScope,
    EvaluationToolset,
    access_token_from_context,
)
from simtj_evaluation_agent.versions import PROMPT_VERSION, TOOL_SET_VERSION
from simtj_evaluation_agent.worker.invoke import (
    AgentInvocationPayload,
    AgentInvocationResponse,
    Usage,
)

configure_third_party_loggers()

MAX_TOKENS_PER_CALL: Final = 32_000
TEMPERATURE: Final = 0

app = BedrockAgentCoreApp()

# The one EA-18 exception (user-approved, MVP): an opening fence line of ``` or ```json, in any
# case and with optional trailing whitespace, paired with a closing ``` line that ends the message.
_FENCE_OPEN: Final = re.compile(r"```(?:json)?[ \t]*\r?", re.IGNORECASE)
_FENCE: Final = "```"


def _unwrap_one_fence(candidate: str) -> str | None:
    """The content of one outer fence, stripped; ``candidate`` unchanged when it is unfenced.

    A message that starts with ``` but is not exactly one well-formed fence gives ``None``.
    """
    if not candidate.startswith(_FENCE):
        return candidate
    first, last = candidate.find("\n"), candidate.rfind("\n")
    if first == -1 or first == last:
        return None  # no closing line
    if not _FENCE_OPEN.fullmatch(candidate[:first]):
        return None
    if candidate[last + 1 :] != _FENCE:
        return None
    return candidate[first + 1 : last].strip()


def extract_final_json(text: str | None) -> str | None:
    """The final message as one JSON object, or ``None``. No repair (EA-18), with one exception.

    The exception: if the trimmed message is wrapped in exactly one Markdown code fence (an opening
    ``` or ```json line, any case, and a closing ``` line at the very end), the content between the
    fence lines is taken and trimmed. The deployed Bedrock model fences its reply; the user
    approved this as a narrow MVP exception to EA-18.

    After that, the rules are unchanged: the text must start with ``{`` and be exactly one JSON
    object. Trailing commas, two objects, prose around an object or a fence, two fenced blocks,
    nested fences and a fence without its closing line all give ``None``.
    """
    if text is None:
        return None
    candidate = _unwrap_one_fence(text.strip())
    if candidate is None or not candidate.startswith("{"):
        return None
    try:
        document = load_json(candidate)
    except ValueError:
        return None
    return candidate if isinstance(document, dict) else None


def build_model() -> Model:
    """Bedrock model from ``BEDROCK_MODEL_ID``; a missing variable fails here (10.4)."""
    return BedrockModel(
        model_id=os.environ["BEDROCK_MODEL_ID"],
        temperature=TEMPERATURE,
        max_tokens=MAX_TOKENS_PER_CALL,
    )


def build_agent(model: Model, toolset: EvaluationToolset, hook: BudgetHook) -> Agent:
    """Exactly the toolset's three tools: no MCP client, no directory loading (8.1, 12.2).

    The default model retry is off: a throttle surfaces as ``THROTTLED`` and the worker owns the
    bounded retry (9.2).
    """
    return Agent(
        model=model,
        tools=list(toolset.tools()),
        system_prompt=load_system_prompt(),
        hooks=[hook],
        callback_handler=None,
        load_tools_from_directory=False,
        record_direct_tool_call=False,
        retry_strategy=None,
    )


def _text_of(message: Any) -> str | None:
    blocks = message.get("content", []) if isinstance(message, dict) else []
    texts = [b["text"] for b in blocks if isinstance(b, dict) and "text" in b]
    return "".join(texts) if texts else None


def _causes(error: BaseException) -> list[BaseException]:
    """The error and everything it wraps: the loop wraps hook and model errors."""
    seen: list[BaseException] = []
    pending: list[BaseException | None] = [error]
    while pending:
        current = pending.pop()
        if current is None or any(current is s for s in seen):
            continue
        seen.append(current)
        pending.extend(
            [current.__cause__, current.__context__, getattr(current, "original_exception", None)]
        )
    return seen


def _outcome_for(error: BaseException) -> str:
    chain = _causes(error)
    for cause in chain:
        if isinstance(cause, BudgetExceeded):
            return cause.reason
    if any(isinstance(cause, ModelThrottledException) for cause in chain):
        return "THROTTLED"
    return "MODEL_ERROR"


def run_invocation(
    payload: AgentInvocationPayload,
    reader: EvidenceReader,
    model: Model,
    *,
    model_id: str,
    clock: Callable[[], float] = time.monotonic,
    nonce_source: Callable[[int], bytes] = secrets.token_bytes,
) -> AgentInvocationResponse:
    """One attempt: real tools, real loop, any ``Model``. Returns the typed response."""
    started = clock()
    nonce = new_nonce(nonce_source)
    ledger = ToolLedger()
    scope = BoundScope(payload.project_id, payload.comparison_id, payload.correlation_id)
    toolset = EvaluationToolset(scope, reader, ledger, nonce)
    tracker = BudgetTracker(started_at=started, deadline_seconds=RUNTIME_ATTEMPT_DEADLINE_SECONDS)
    hook = BudgetHook(tracker, clock, MAX_TOKENS_PER_CALL)
    agent = build_agent(model, toolset, hook)
    outcome, raw = "OUTPUT", None
    try:
        result = agent(build_user_message(payload, nonce))
        final = hook.sync(agent)  # the last call's usage is visible only now
        if isinstance(final, Stop):
            raise BudgetExceeded(final.reason)
        raw = extract_final_json(_text_of(result.message))
    except Exception as error:  # noqa: BLE001 - every failure becomes a typed outcome
        outcome = _outcome_for(error)
    return AgentInvocationResponse(
        outcome=outcome,  # type: ignore[arg-type]
        raw_output=raw if outcome == "OUTPUT" else None,
        tool_ledger=ledger,
        usage=Usage(input_tokens=tracker.input_tokens, output_tokens=tracker.output_tokens),
        model_id=model_id,
        prompt_version=PROMPT_VERSION,
        tool_set_version=TOOL_SET_VERSION,
        agent_latency_ms=int((clock() - started) * 1000),
    )


@app.entrypoint
def invoke(payload: dict[str, Any], context: Any) -> dict[str, Any]:
    parsed = AgentInvocationPayload.model_validate(payload)  # strict: exactly the 1.13 fields
    token = access_token_from_context(context)
    if token is None:
        raise ValueError("the caller token header is missing")
    import boto3

    from simtj_evaluation_agent.evidence import load_api_base_url

    base_url = load_api_base_url(boto3.client("ssm"), os.environ["API_BASE_URL_PARAMETER"])
    reader = EvidenceReader(base_url, token, parsed.correlation_id)
    recorded = recorded_model_from(os.environ)  # local only; refused when deployed
    if recorded is not None:
        response = run_invocation(parsed, reader, recorded, model_id=RECORDED_MODEL_ID)
        return load_json(response.model_dump_json(by_alias=True))
    model_id = os.environ["BEDROCK_MODEL_ID"]
    response = run_invocation(parsed, reader, build_model(), model_id=model_id)
    return load_json(response.model_dump_json(by_alias=True))


if (
    __name__ == "__main__"
):  # the container entrypoint: AgentCore sends /ping and /invocations to :8080
    app.run()
