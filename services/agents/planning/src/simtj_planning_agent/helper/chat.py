"""AI Helper chat turn and memory operations (slice 1, read-only).

``run_helper_chat`` is one whole turn: strict ``HelperChatRequest`` parse, caller identity from
the access token, project access check as the caller, a Strands ``Agent`` with the thirteen
read-only Helper tools (plus ``propose_scenario_edit`` for a caller who may request proposals in a
full scenario scope), the AgentCore session manager (sanitizing, namespaced by project and
caller) and the Budget_Hook, then the response built from the citation ledger and the numeric
guard. The model and the session manager are injected: the live paths build ``BedrockModel`` and
``SanitizingSessionManager``; tests inject a scripted model and no session manager.

Nothing here logs the request, prompt, tool results, memory or model output.
"""

import hashlib
import time
from collections import OrderedDict
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from typing import Any, Final

from pydantic import MISSING
from simtj_contracts import ContractIssues, parse_contract, to_error_envelope
from simtj_contracts.validation import to_wire
from strands import Agent
from strands.models import Model
from strands.tools.executors import SequentialToolExecutor

from simtj_planning_agent.access import PLANNING_PERMISSION, caller_role, decide_access
from simtj_planning_agent.agent.budget import BudgetExceeded, BudgetTracker
from simtj_planning_agent.agent.budget_hook import BudgetHook
from simtj_planning_agent.agent.untrusted import new_nonce
from simtj_planning_agent.helper.citations import CitationLedger
from simtj_planning_agent.helper.focus_reads import focus_scope
from simtj_planning_agent.helper.identity import (
    InvalidIdentity,
    actor_id,
    caller_subject,
    token_claims,
)
from simtj_planning_agent.helper.memory import (
    MemoryRecordsPort,
    MemoryWritePort,
    clear_memory,
    list_memory,
    write_memory,
)
from simtj_planning_agent.helper.prompts import (
    build_user_content,
    load_system_prompt,
    map_context,
    prompt_version,
)
from simtj_planning_agent.helper.proposal import (
    ProposalContext,
    ProposalHolder,
    predicted_quantity_tokens,
)
from simtj_planning_agent.helper.reply_guard import (
    MAX_REPORTED_TOKENS,
    clip_reply,
    delegation_claim,
    disallowed_number_tokens,
    proposal_numbers,
    reply_policy_violation,
    request_numbers,
)
from simtj_planning_agent.helper.safe_replies import (
    delegation_pending_reply,
    safe_reply,
    unverified_number_reply,
)
from simtj_planning_agent.helper.tools import (
    HelperScope,
    HelperToolset,
    tool_set_version,
)
from simtj_planning_agent.limits import MAX_TOTAL_TOKENS, RUNTIME_ATTEMPT_DEADLINE_SECONDS
from simtj_planning_agent.logging import log_event
from simtj_planning_agent.tools.ledger import ToolLedger
from simtj_planning_agent.tools.simtj_client import SimtjReadClient

MAX_HELPER_TOOL_CALLS: Final = 8  # 6 before the proposal tool (A-29, decided 2026-11-28)
UNGROUNDED_NUMBER: Final = "UNGROUNDED_NUMBER"
IDEMPOTENCY_CACHE_SIZE: Final = 128
HELPER_PERMISSION: Final = "helper.use"  # gates chat and memory list/clear (DC-50)
EVALUATION_PERMISSION: Final = "evaluation.request"  # delegation to the evaluation agent
DELEGATION_CLAIM: Final = "DELEGATION_CLAIM"
CLEAR_CACHE_SCOPE: Final = "\x00memory.clear"  # cannot equal a client sessionId
_STATUS: Final = {
    "VALIDATION_ERROR": 400,
    "UNAUTHENTICATED": 401,
    "FORBIDDEN": 403,
    "NOT_FOUND": 404,
    "IDEMPOTENCY_CONFLICT": 409,
    "RATE_LIMITED": 429,
    "INTERNAL_ERROR": 500,
    "SERVICE_UNAVAILABLE": 503,
}

type ClientFactory = Callable[[str, str, str], SimtjReadClient]
type SessionFactory = Callable[[str, str], Any]  # (sessionId, actorId) -> session manager|None


@dataclass(frozen=True, slots=True)
class HelperResult:
    """``body`` is a ``HelperChatResponse`` (or memory response) or an ``ErrorEnvelope`` wire.

    ``category`` is the closed failure category of a non-success outcome (an error envelope, or
    the safe reply of a guardrail intervention). It is never part of the wire body.
    """

    status: int
    body: dict[str, Any]
    category: str | None = None
    offending_tokens: int | None = None  # count only, never the token text (17.23)


@dataclass(slots=True)
class HelperDeps:
    model: Callable[[], Model]
    client_factory: ClientFactory
    session_factory: SessionFactory
    memory_port: Callable[[], MemoryRecordsPort]
    model_id: str
    random_bytes: Callable[[int], bytes]
    monotonic: Callable[[], float] = time.monotonic
    # SPIN_DELEGATION_ENABLED of the runtime. Off (the default): no delegation tool, no prompt
    # section and no ``Delegation:`` context line, so a turn is the same as before the feature.
    delegation_enabled: bool = False
    # The ``CreateEvent`` writer of ``helper.memory.write``. ``None``: that operation answers
    # ``SERVICE_UNAVAILABLE`` (category ``MEMORY``) and the Helper_API keeps the durable record.
    memory_writer: Callable[[], MemoryWritePort] | None = None


class IdempotencyCache:
    """Bounded replay cache for chat turns: (actor, session, key) -> (message hash, result)."""

    def __init__(self, size: int = IDEMPOTENCY_CACHE_SIZE) -> None:
        self._size = size
        self._items: OrderedDict[tuple[str, str, str], tuple[str, HelperResult]] = OrderedDict()

    def get(self, key: tuple[str, str, str]) -> tuple[str, HelperResult] | None:
        item = self._items.get(key)
        if item is not None:
            self._items.move_to_end(key)
        return item

    def put(self, key: tuple[str, str, str], digest: str, result: HelperResult) -> None:
        self._items[key] = (digest, result)
        self._items.move_to_end(key)
        while len(self._items) > self._size:
            self._items.popitem(last=False)


_DEFAULT_CATEGORY: Final = {
    "VALIDATION_ERROR": "VALIDATION",
    "UNAUTHENTICATED": "AUTH",
    "FORBIDDEN": "AUTH",
    "NOT_FOUND": "NOT_FOUND",
    "IDEMPOTENCY_CONFLICT": "IDEMPOTENCY",
    "RATE_LIMITED": "THROTTLED",
    "SERVICE_UNAVAILABLE": "DEPENDENCY",
    "INTERNAL_ERROR": "INTERNAL",
}


def error_result(
    code: str,
    correlation_id: str,
    issues: ContractIssues | None = None,
    category: str | None = None,
) -> HelperResult:
    """A data-free ``ErrorEnvelope``: stable code, no internal detail (tech.md).

    ``correlation_id`` must be a lowercase UUID; every caller passes one that was validated or
    freshly generated, so building the envelope cannot fail on it.
    """
    envelope = to_error_envelope(
        issues if issues is not None else ContractIssues(code=code, field_errors=()),
        correlation_id,
    )
    return HelperResult(
        _STATUS.get(code, 500),
        to_wire(envelope),
        category or _DEFAULT_CATEGORY.get(code, "INTERNAL"),
    )


def _log(event: str, **fields: Any) -> None:
    log_event(event, **fields)


CHAT_OPERATION: Final = "helper.chat"
MEMORY_LIST_OPERATION: Final = "helper.memory.list"
MEMORY_CLEAR_OPERATION: Final = "helper.memory.clear"
MEMORY_WRITE_OPERATION: Final = "helper.memory.write"
UNKNOWN_OPERATION: Final = "helper.unknown"


def log_outcome(operation: str, result: HelperResult, correlation_id: str) -> None:
    """One sanitized line for a non-success outcome: ids, operation, category and error code.

    Never the message, the request, tool data or model output. A 200 result with a category is
    a safe reply (guardrail or reply policy): it has a category and no error code.
    """
    if result.status == 200 and result.category is None:
        return
    fields: dict[str, Any] = {
        "correlationId": correlation_id,
        "operation": operation,
        "failureCategory": result.category or "INTERNAL",
    }
    code = result.body.get("code")
    if result.status != 200 and isinstance(code, str):
        fields["errorCode"] = code
    if result.status == 200 and result.category == UNGROUNDED_NUMBER:
        fields["outcome"] = "fallback"  # the repair turn did not fix it; the user got a safe reply
        if result.offending_tokens is not None:
            fields["offendingTokenCount"] = result.offending_tokens
    _log("helper.failed", **fields)


def unexpected_result(operation: str, correlation_id: str) -> HelperResult:
    """The envelope for an exception no path handled: logged, never raised to the runtime."""
    result = error_result("INTERNAL_ERROR", correlation_id, category="UNEXPECTED")
    log_outcome(operation, result, correlation_id)
    return result


@dataclass(frozen=True, slots=True)
class Caller:
    actor: str
    role: str | None = None


def authenticate(
    project_id: str,
    access_token: str,
    correlation_id: str,
    client_factory: ClientFactory,
) -> Caller | HelperResult:
    """Identity from the token, then ``GET /projects/<id>`` as the caller (membership check).

    The API answers 404 for a project the caller cannot see, so a non-member learns nothing.
    """
    try:
        subject = caller_subject(access_token)
        role = caller_role(token_claims(access_token))
    except InvalidIdentity:
        return error_result("UNAUTHENTICATED", correlation_id)
    client = client_factory(project_id, access_token, correlation_id)
    try:
        outcome = client.get_json(f"/projects/{project_id}")
    finally:
        client.close()
    status = outcome.status
    if outcome.timed_out or status is None:
        return error_result("SERVICE_UNAVAILABLE", correlation_id)
    if 200 <= status <= 299:
        # The project answered 2xx, so the caller is a member (or an Admin): the grant decides.
        access = decide_access(role, HELPER_PERMISSION, True, True)
        if not access.allowed:
            return error_result(access.code or "FORBIDDEN", correlation_id)
        return Caller(actor_id(project_id, subject), role)
    code = {401: "UNAUTHENTICATED", 403: "FORBIDDEN", 404: "NOT_FOUND"}.get(
        status, "SERVICE_UNAVAILABLE"
    )
    return error_result(code, correlation_id)


def _parse(contract: str, payload: Any, correlation_id: str) -> Any | HelperResult:
    if not isinstance(payload, Mapping):
        return error_result("VALIDATION_ERROR", correlation_id)
    parsed = parse_contract(contract, dict(payload))
    if not parsed.ok:
        return error_result("VALIDATION_ERROR", correlation_id, parsed.issues)
    return parsed.value


def _last_assistant_text(agent: Agent) -> str | None:
    for message in reversed(agent.messages):
        if message.get("role") == "assistant":
            parts = [block["text"] for block in message.get("content", []) if "text" in block]
            return "".join(parts).strip() if parts else None
    return None


def _walk_errors(error: BaseException) -> list[BaseException]:
    seen: list[BaseException] = []
    current: BaseException | None = error
    while current is not None and all(current is not s for s in seen):
        seen.append(current)
        current = current.__cause__ or current.__context__
    return seen


def _failure(error: BaseException) -> tuple[str, str]:
    """(error code, failure category) of a failed turn. No message text is kept."""
    chain = _walk_errors(error)
    if any(isinstance(e, BudgetExceeded) for e in chain):
        return "SERVICE_UNAVAILABLE", "BUDGET"
    if any(type(e).__name__ in ("ModelThrottledException", "ThrottlingException") for e in chain):
        return "RATE_LIMITED", "THROTTLED"
    return "SERVICE_UNAVAILABLE", "MODEL_ERROR"


GUARDRAIL_STOP_REASON: Final = "guardrail_intervened"


def _repair_instruction(tokens: list[str]) -> str:
    """The one system-side follow-up: the offending number tokens only, no reply text."""
    return (
        "Your reply contained numbers that are not in the tool results: "
        f"{', '.join(tokens)}. Rewrite the reply without them, or call a tool to obtain them."
    )


def _safe_response(
    request: Any, correlation_id: str, category: str, reply: str | None = None
) -> HelperResult:
    """A 200 ``HelperChatResponse`` with the localized safe reply: no citations, no actions.

    Used when the Bedrock Guardrail intervened, the reply policy blocked the reply, or numbers
    stayed ungrounded after the repair turn (``reply`` then carries that specific wording).
    Partial tool output of a blocked turn is dropped, so a blocked turn cannot move the map.
    """
    response = _parse(
        "HelperChatResponse",
        {
            "sessionId": request.session_id,
            "reply": reply if reply is not None else safe_reply(request.locale),
            "citations": [],
            "uiActions": [],
            "disclosure": "AI",
            "correlationId": correlation_id,
        },
        correlation_id,
    )
    if isinstance(response, HelperResult):
        return error_result("INTERNAL_ERROR", correlation_id, category="RESPONSE_INVALID")
    return HelperResult(200, to_wire(response), category)


def _ungrounded_fallback(request: Any, correlation_id: str, offending: int = 0) -> HelperResult:
    """The 200 safe reply for numbers that stayed ungrounded after the repair turn.

    No draft and no ``uiActions`` (17.23). Only the number of offending tokens is kept.
    """
    result = _safe_response(
        request, correlation_id, UNGROUNDED_NUMBER, unverified_number_reply(request.locale)
    )
    return HelperResult(result.status, result.body, result.category, offending)


def _proposal_mode(caller: Caller, wire: Mapping[str, Any]) -> str:
    """``AVAILABLE`` only with ``proposal.request`` and the scenario, version and revision ids.

    ``areaId`` is not required (17.1 to 17.3 as widened for the replay and comparison pages,
    which send no study area). The toolset takes the area from the request, else from the bound
    scenario (``ScenarioReads.bound_area_id``, the memoized scope-checked read), so deciding the
    mode reads nothing. An area that does not resolve makes ``propose_scenario_edit`` answer
    ``NO_NETWORK_REVISION`` or a tool error, never a draft.
    """
    if not decide_access(caller.role, PLANNING_PERMISSION, True, True).allowed:
        return "NO_PERMISSION"
    scope_keys = ("scenarioId", "scenarioVersionId", "networkRevisionId")
    return "AVAILABLE" if all(wire.get(k) for k in scope_keys) else "NO_SCOPE"


def _delegation_available(caller: Caller, enabled: bool) -> bool:
    """The flag is on and the caller may ask for at least one of the two delegations.

    The Helper_API checks the exact permission again before it starts anything; a role with one
    permission and not the other gets its stated refusal there.
    """
    if not enabled:
        return False
    return any(
        decide_access(caller.role, permission, True, True).allowed
        for permission in (PLANNING_PERMISSION, EVALUATION_PERMISSION)
    )


def _log_id_fields(request: Any, correlation_id: str) -> dict[str, Any]:
    return {
        "projectId": request.project_id,
        "correlationId": correlation_id,
        "locale": request.locale,
    }


def run_helper_chat(
    payload: Any,
    access_token: str,
    correlation_id: str,
    deps: HelperDeps,
    cache: IdempotencyCache | None = None,
) -> HelperResult:
    """One chat turn. Always returns a result; it never raises, whatever fails.

    Any exception, including a session-manager, memory or tool-setup error, becomes an
    ``INTERNAL_ERROR`` envelope. Every non-success outcome writes one sanitized log line.
    """
    try:
        result = _chat_turn(payload, access_token, correlation_id, deps, cache)
    except Exception:
        return unexpected_result(CHAT_OPERATION, correlation_id)
    log_outcome(CHAT_OPERATION, result, correlation_id)
    return result


def _replayed(result: HelperResult, correlation_id: str) -> HelperResult:
    """A cached reply for this request: same content, this request's ``correlationId``."""
    body = dict(result.body)
    if "correlationId" in body:
        body["correlationId"] = correlation_id
    return HelperResult(result.status, body, result.category)


def _chat_turn(
    payload: Any,
    access_token: str,
    correlation_id: str,
    deps: HelperDeps,
    cache: IdempotencyCache | None,
) -> HelperResult:
    started = deps.monotonic()
    parsed = _parse("HelperChatRequest", payload, correlation_id)
    if isinstance(parsed, HelperResult):
        return parsed
    request = parsed
    wire = to_wire(request)
    log_ids = _log_id_fields(request, correlation_id)

    # ``authenticate`` checks membership, then ``helper.use``, before any model/tool/memory work.
    caller = authenticate(request.project_id, access_token, correlation_id, deps.client_factory)
    if isinstance(caller, HelperResult):
        return caller

    replay_key = (caller.actor, request.session_id, request.idempotency_key)
    digest = hashlib.sha256(
        (
            request.message + "\n" + str(wire["context"]) + str(wire.get("runId")) + request.locale
        ).encode()
    ).hexdigest()
    if cache is not None and (hit := cache.get(replay_key)) is not None:
        if hit[0] != digest:
            return error_result("IDEMPOTENCY_CONFLICT", correlation_id)
        return _replayed(hit[1], correlation_id)

    nonce = new_nonce(deps.random_bytes)
    ledger, citations = ToolLedger(), CitationLedger()
    client = deps.client_factory(request.project_id, access_token, correlation_id)
    scope = HelperScope(
        project_id=request.project_id,
        area_id=wire.get("areaId"),
        network_revision_id=wire.get("networkRevisionId"),
        locale=request.locale,
        correlation_id=correlation_id,
        scenario_id=wire.get("scenarioId"),
        scenario_version_id=wire.get("scenarioVersionId"),
        run_id=wire.get("runId"),
        selected_signal_ids=tuple(wire["context"].get("selectedSignalIds", ())),
        focus=focus_scope(wire["context"]),
    )
    user_numbers = request_numbers(
        [
            request.message,
            str(map_context(wire)),
            request.project_id,
            *(
                wire.get(k, "")
                for k in ("areaId", "networkRevisionId", "scenarioId", "scenarioVersionId", "runId")
            ),
        ]
    )
    mode = _proposal_mode(caller, wire)
    holder = ProposalHolder()
    proposal = (
        ProposalContext(
            holder=holder,
            message=request.message,
            user_numbers=frozenset(user_numbers),
            locale=request.locale,
            random_bytes=deps.random_bytes,
        )
        if mode == "AVAILABLE"
        else None
    )
    delegation_mode = _delegation_available(caller, deps.delegation_enabled)
    toolset = HelperToolset(
        scope, client, ledger, citations, nonce, proposal, delegation=delegation_mode
    )
    tracker = BudgetTracker(
        deps.monotonic(),
        max_tool_calls=MAX_HELPER_TOOL_CALLS,
        max_total_tokens=MAX_TOTAL_TOKENS,
        deadline_seconds=RUNTIME_ATTEMPT_DEADLINE_SECONDS,
    )
    system_prompt = load_system_prompt(delegation=delegation_mode)

    def ungrounded(text: str) -> list[str]:
        """Number tokens of ``text`` found in neither a tool result nor the user's request."""
        allowed = set(ledger.allowed_numbers) | user_numbers | proposal_numbers(holder.draft)
        offending = disallowed_number_tokens(text, allowed)
        if holder.draft is not None:  # a grounded number is still no predicted result (17.22)
            offending += [t for t in predicted_quantity_tokens(text) if t not in offending]
        return offending[:MAX_REPORTED_TOKENS]

    repaired = repair_failed = False

    def _repair_turn(agent: Agent, offending: list[str]) -> tuple[str | None, bool, bool]:
        """Run the single repair turn: ``(reply, failed, guardrail intervened)``.

        A spent budget is ``failed`` (the user gets the fallback). Any other error propagates.
        """
        try:
            result = agent(_repair_instruction(offending))
        except Exception as error:
            if any(isinstance(e, BudgetExceeded) for e in _walk_errors(error)):
                return None, True, False
            raise
        stopped = getattr(result, "stop_reason", None) == GUARDRAIL_STOP_REASON
        return _last_assistant_text(agent), False, stopped

    try:
        agent = Agent(
            model=deps.model(),
            tools=list(toolset.tools()),
            hooks=[BudgetHook(tracker, deps.monotonic)],
            system_prompt=system_prompt,
            session_manager=deps.session_factory(request.session_id, caller.actor),
            callback_handler=None,
            load_tools_from_directory=False,
            retry_strategy=None,
            tool_executor=SequentialToolExecutor(),
        )
        outcome = agent(build_user_content(wire, nonce, mode, delegation_mode))
        intervened = getattr(outcome, "stop_reason", None) == GUARDRAIL_STOP_REASON
        reply = _last_assistant_text(agent)
        if not intervened and reply:
            reply = clip_reply(reply)
            offending = (
                []
                if reply_policy_violation(reply, system_prompt, nonce) is not None
                else ungrounded(reply)
            )
            if offending:
                # Exactly one repair turn in the same agent: same budget and tools, counted in
                # usage. The tools (and the client) stay open until it ends.
                reply, repair_failed, intervened = _repair_turn(agent, offending)
                repaired = True
    except Exception as error:
        code, category = _failure(error)
        return error_result(code, correlation_id, category=category)
    finally:
        client.close()

    if intervened:  # category only: never the model, guardrail or user text
        return _safe_response(request, correlation_id, "GUARDRAIL_INTERVENED")
    if not reply:
        if repaired:
            return _ungrounded_fallback(request, correlation_id)
        return error_result("INTERNAL_ERROR", correlation_id, category="EMPTY_REPLY")
    reply = clip_reply(reply)
    if (violation := reply_policy_violation(reply, system_prompt, nonce)) is not None:
        return _safe_response(request, correlation_id, violation)
    leftover = [] if repair_failed else ungrounded(reply)
    if repair_failed or leftover:
        return _ungrounded_fallback(request, correlation_id, len(leftover))

    ui_actions = citations.ui_actions()
    if holder.draft is not None:  # a clean turn only: every other path above returned no draft
        ui_actions.append(holder.draft.action())
    delegated = toolset.delegation.holder.action if toolset.delegation is not None else None
    claimed = False
    if toolset.delegation is not None and delegation_claim(reply, delegated is not None):
        # The reply states a result of a delegation that has only been requested (or says Spín
        # ran something). Keep the request, replace the words: nothing is reported as done.
        claimed = True
        reply = delegation_pending_reply(delegated, request.locale)
    if delegated is not None:  # at most one, and never next to a draft (the tools refuse both)
        ui_actions.append(delegated)
    response = _parse(
        "HelperAgentChatResponse",
        {
            "sessionId": request.session_id,
            "reply": reply,
            "citations": citations.citations,
            "uiActions": ui_actions,
            "disclosure": "AI",
            "correlationId": correlation_id,
        },
        correlation_id,
    )
    if isinstance(response, HelperResult):
        return error_result("INTERNAL_ERROR", correlation_id, category="RESPONSE_INVALID")

    result = HelperResult(200, to_wire(response), DELEGATION_CLAIM if claimed else None)
    if cache is not None and not claimed:
        cache.put(replay_key, digest, result)
    counts: dict[str, int] = {}
    for entry in ledger.entries:
        counts[entry.tool] = counts.get(entry.tool, 0) + 1
    _log(
        "helper.chat.ok",
        **log_ids,
        promptVersion=prompt_version(delegation_mode).replace("@", "-").replace("+", "-"),
        toolSetVersion=tool_set_version(delegation_mode)[:16],
        inputTokens=tracker.input_tokens,
        outputTokens=tracker.output_tokens,
        toolCallCounts=counts,
        **({"outcome": "repaired"} if repaired else {}),
        durationMs=max(0, int((deps.monotonic() - started) * 1000)),
    )
    return result


def run_memory_list(
    payload: Any, access_token: str, correlation_id: str, deps: HelperDeps
) -> HelperResult:
    """List memory. Never raises; every non-success outcome writes one sanitized log line."""
    try:
        result = _memory_list(payload, access_token, correlation_id, deps)
    except Exception:
        return unexpected_result(MEMORY_LIST_OPERATION, correlation_id)
    log_outcome(MEMORY_LIST_OPERATION, result, correlation_id)
    return result


def _memory_list(
    payload: Any, access_token: str, correlation_id: str, deps: HelperDeps
) -> HelperResult:
    parsed = _parse("HelperMemoryListRequest", payload, correlation_id)
    if isinstance(parsed, HelperResult):
        return parsed
    caller = authenticate(parsed.project_id, access_token, correlation_id, deps.client_factory)
    if isinstance(caller, HelperResult):
        return caller
    try:
        page = list_memory(deps.memory_port(), parsed, caller.actor, correlation_id)
    except Exception:
        return error_result("SERVICE_UNAVAILABLE", correlation_id, category="MEMORY")
    return HelperResult(200, to_wire(page))


def run_memory_clear(
    payload: Any,
    access_token: str,
    correlation_id: str,
    deps: HelperDeps,
    cache: IdempotencyCache | None = None,
) -> HelperResult:
    """Clear memory. ``idempotencyKey`` dedupes a replay: the same key and request returns the
    first result without deleting again; the same key with another request is a conflict.
    Never raises; every non-success outcome writes one sanitized log line."""
    try:
        result = _memory_clear(payload, access_token, correlation_id, deps, cache)
    except Exception:
        return unexpected_result(MEMORY_CLEAR_OPERATION, correlation_id)
    log_outcome(MEMORY_CLEAR_OPERATION, result, correlation_id)
    return result


def _memory_clear(
    payload: Any,
    access_token: str,
    correlation_id: str,
    deps: HelperDeps,
    cache: IdempotencyCache | None,
) -> HelperResult:
    parsed = _parse("HelperMemoryClearRequest", payload, correlation_id)
    if isinstance(parsed, HelperResult):
        return parsed
    caller = authenticate(parsed.project_id, access_token, correlation_id, deps.client_factory)
    if isinstance(caller, HelperResult):
        return caller
    replay_key = (caller.actor, CLEAR_CACHE_SCOPE, parsed.idempotency_key)
    ids = [] if parsed.record_ids is MISSING else sorted(set(parsed.record_ids))
    digest = hashlib.sha256(f"{parsed.scope}\n{ids}".encode()).hexdigest()
    if cache is not None and (hit := cache.get(replay_key)) is not None:
        if hit[0] != digest:
            return error_result("IDEMPOTENCY_CONFLICT", correlation_id)
        return _replayed(hit[1], correlation_id)
    try:
        done = clear_memory(deps.memory_port(), parsed, caller.actor, correlation_id)
    except Exception:
        return error_result("SERVICE_UNAVAILABLE", correlation_id, category="MEMORY")
    _log("helper.memory.clear.ok", projectId=parsed.project_id, correlationId=correlation_id)
    result = HelperResult(200, to_wire(done))
    if cache is not None:
        cache.put(replay_key, digest, result)
    return result


def run_memory_write(
    payload: Any, access_token: str, project_id: str, correlation_id: str, deps: HelperDeps
) -> HelperResult:
    """Store one recommendation pointer (``helper.memory.write``). Never raises.

    ``payload`` is the closed ``{kind, text}`` pair the Helper_API sends; it has no project id of
    its own, the envelope's ``projectId`` (already checked against the route) is used. The caller
    is the token's subject, as for every other operation.
    """
    try:
        result = _memory_write(payload, access_token, project_id, correlation_id, deps)
    except Exception:
        return unexpected_result(MEMORY_WRITE_OPERATION, correlation_id)
    log_outcome(MEMORY_WRITE_OPERATION, result, correlation_id)
    return result


def _memory_write(
    payload: Any, access_token: str, project_id: str, correlation_id: str, deps: HelperDeps
) -> HelperResult:
    if not isinstance(payload, Mapping):
        return error_result("VALIDATION_ERROR", correlation_id)
    caller = authenticate(project_id, access_token, correlation_id, deps.client_factory)
    if isinstance(caller, HelperResult):
        return caller
    if deps.memory_writer is None:
        return error_result("SERVICE_UNAVAILABLE", correlation_id, category="MEMORY")
    try:
        body = write_memory(deps.memory_writer(), payload, caller.actor, correlation_id, project_id)
    except Exception:
        return error_result("SERVICE_UNAVAILABLE", correlation_id, category="MEMORY")
    if body is None:
        return error_result("VALIDATION_ERROR", correlation_id)
    _log("helper.memory.write.ok", projectId=project_id, correlationId=correlation_id)
    return HelperResult(200, body)
