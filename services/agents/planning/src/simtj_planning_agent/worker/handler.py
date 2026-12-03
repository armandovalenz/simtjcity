"""Planning_Worker Lambda handler (design "Planning_Worker" flow, steps 1 to 7).

1. ``QUEUED -> RUNNING`` with ``startedAt`` and ``attempt = 1``; a failed condition is a
   duplicate or late event, logged ``DUPLICATE_EVENT``, and the worker exits (6.1).
2. Load the Network_Id_Index of the stored ``baseNetworkRevisionId`` (``INDEX_UNAVAILABLE``).
3. Attempts through the ``RuntimeInvoker``, each with a fresh session and the same payload.
4. ``OUTPUT`` runs the Output_Guard with the note in memory only (10.7).
5. ``next_step`` allows at most two attempts.
6. Persist, or ``RUNNING -> FAILED`` with the localized envelope and at most five rejections.
7. One ``planning.request.completed`` line with exactly the 7.1 fields.

An unhandled exception gives a best-effort ``FAILED`` / ``INTERNAL_ERROR`` and is re-raised so
the event reaches the DLQ. Nothing here writes a ``SCENARIO#`` item or ``interventions.json``.
"""

import os
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, Final, Protocol

from simtj_contracts import (
    ContractIssues,
    NetworkIdIndex,
    load_json,
    network_id_index_key,
    parse_contract,
    to_error_envelope,
    to_wire,
)

from simtj_planning_agent.api.models import PlanningRequestItem
from simtj_planning_agent.api.store import CorruptItem, iso, load_planning_request, request_key
from simtj_planning_agent.guard.guard import GuardContext, GuardResult, Rejection, guard_output
from simtj_planning_agent.guard.wording import CausalWordingList
from simtj_planning_agent.limits import (
    AGENT_ATTEMPT_TIMEOUT_SECONDS,
    MAX_REJECTIONS_RECORDED,
    WORKER_FINISH_MARGIN_SECONDS,
    WORKER_TIMEOUT_SECONDS,
)
from simtj_planning_agent.logging import log_event
from simtj_planning_agent.ports import (
    ArtifactStore,
    Clock,
    Cond,
    ConditionFailed,
    IdSource,
    PlanningStore,
    StoreUnavailable,
    Update,
)
from simtj_planning_agent.tools.ledger import ToolLedger
from simtj_planning_agent.worker.invoke import (
    AgentInvocationPayload,
    AgentInvocationResponse,
    RuntimeAttemptFailed,
    RuntimeInvoker,
    WorkerEvent,
    build_agent_payload,
    session_id,
)
from simtj_planning_agent.worker.persist import persist
from simtj_planning_agent.worker.policy import (
    FAILURE_MESSAGE,
    AttemptOutcome,
    Fail,
    Persist,
    Retry,
    failure_envelope,
    next_step,
)

COMPLETED_EVENT: Final = "planning.request.completed"
NO_FAILURE: Final = "NONE"


class IndexUnavailable(Exception):
    pass


class NetworkIdIndexLoader(Protocol):
    def load(self, project_id: str, area_id: str, network_revision_id: str) -> NetworkIdIndex: ...


class S3NetworkIdIndexLoader:
    """Reads ``network-id-index.json`` with ``s3:GetObject`` (PA-7)."""

    def __init__(self, artifacts: Any) -> None:
        self._artifacts = artifacts

    def load(self, project_id: str, area_id: str, network_revision_id: str) -> NetworkIdIndex:
        key = network_id_index_key(
            project_id=project_id, area_id=area_id, network_revision_id=network_revision_id
        )
        try:
            parsed = parse_contract("NetworkIdIndex", load_json(self._artifacts.get(key)))
        except Exception as error:
            raise IndexUnavailable("network id index unreadable") from error
        if not parsed.ok or not isinstance(parsed.value, NetworkIdIndex):
            raise IndexUnavailable("network id index invalid")
        if parsed.value.network_revision_id != network_revision_id:
            raise IndexUnavailable("network id index is for another revision")
        return parsed.value


@dataclass(frozen=True)
class WorkerDeps:
    store: PlanningStore
    artifacts: ArtifactStore
    runtime: RuntimeInvoker
    index_loader: NetworkIdIndexLoader
    wording: CausalWordingList
    clock: Clock
    ids: IdSource
    log: Callable[..., None] = field(default=log_event)


@dataclass
class _Run:
    """Mutable bookkeeping of one request across attempts (never stored as is)."""

    history: list[AttemptOutcome] = field(default_factory=list)
    input_tokens: int = 0
    output_tokens: int = 0
    agent_latency_ms: int = 0
    tool_calls: dict[str, int] = field(default_factory=dict)
    model_id: str | None = None
    prompt_version: str | None = None
    tool_set_version: str | None = None
    rejections: tuple[Rejection, ...] = ()
    kept: int = 0
    last_guard: GuardResult | None = None

    def add_response(self, response: AgentInvocationResponse, ledger: ToolLedger) -> None:
        self.input_tokens += response.usage.input_tokens
        self.output_tokens += response.usage.output_tokens
        self.agent_latency_ms += response.agent_latency_ms
        for name, count in ledger.tool_call_counts().items():
            self.tool_calls[name] = self.tool_calls.get(name, 0) + count
        self.model_id = response.model_id
        self.prompt_version = response.prompt_version
        self.tool_set_version = response.tool_set_version


def _rejection_records(rejections: tuple[Rejection, ...]) -> list[dict[str, Any]]:
    return [
        {
            "candidateIndex": r.candidate_index,
            "reason": r.reason,
            "unresolvedIds": list(r.detail),
            "unresolvedIdCount": r.unresolved_count,
        }
        for r in rejections[:MAX_REJECTIONS_RECORDED]
    ]


def _result_fields(run: _Run) -> dict[str, Any]:
    fields: dict[str, Any] = {
        "rejections": _rejection_records(run.rejections),
        "usage": {
            "attempts": len(run.history),
            "inputTokens": run.input_tokens,
            "outputTokens": run.output_tokens,
            "agentLatencyMs": run.agent_latency_ms,
        },
    }
    for name, value in (
        ("modelId", run.model_id),
        ("promptVersion", run.prompt_version),
        ("toolSetVersion", run.tool_set_version),
    ):
        if value is not None:
            fields[name] = value
    return fields


def _guard_context(
    item: PlanningRequestItem,
    note: str | None,
    deps: WorkerDeps,
    source_request_id: str | None = None,
) -> GuardContext:
    return GuardContext(
        proposal_id=deps.ids.proposal_id(),
        project_id=item.project_id,
        source_scenario_version_id=item.source_scenario_version_id,
        base_network_revision_id=item.base_network_revision_id,
        demand_revision_id=item.demand_revision_id,
        goal=item.goal,
        locale=item.locale,
        correlation_id=item.correlation_id,
        created_at=iso(deps.clock.now()),
        note=note,
        source_request_id=source_request_id,
    )


def _start(deps: WorkerDeps, request_id: str) -> bool:
    try:
        deps.store.update(
            Update(
                key=request_key(request_id),
                set={"status": "RUNNING", "startedAt": iso(deps.clock.now()), "attempt": 1},
                condition=Cond("attr_eq", "status", "QUEUED"),
            )
        )
    except ConditionFailed:
        return False
    return True


def _attempt(
    deps: WorkerDeps,
    payload: AgentInvocationPayload,
    event: WorkerEvent,
    item: PlanningRequestItem,
    index: NetworkIdIndex,
    run: _Run,
    deadline: datetime,
) -> AttemptOutcome:
    number = len(run.history) + 1
    remaining = (deadline - deps.clock.now()).total_seconds() - WORKER_FINISH_MARGIN_SECONDS
    timeout = min(float(AGENT_ATTEMPT_TIMEOUT_SECONDS), remaining)
    if timeout <= 0:
        return AttemptOutcome("ATTEMPT_TIMEOUT")
    try:
        response = deps.runtime.invoke(
            payload, event.access_token, session_id(item.request_id, number), timeout
        )
    except RuntimeAttemptFailed as failure:
        return AttemptOutcome("MODEL_ERROR" if failure.category == "OUTPUT" else failure.category)
    try:
        ledger = response.ledger()
    except ValueError:
        return AttemptOutcome("MODEL_ERROR")
    run.add_response(response, ledger)
    if response.outcome != "OUTPUT":
        return AttemptOutcome(response.outcome)
    ctx = _guard_context(item, event.note, deps, event.source_request_id)
    result = guard_output(response.raw_output, ctx, index, ledger, deps.wording)
    run.last_guard = result
    run.rejections = result.rejections
    kept = 0 if result.proposal is None else len(result.proposal.candidates)
    run.kept = kept
    return AttemptOutcome("OUTPUT", kept)


def _fail(deps: WorkerDeps, item: PlanningRequestItem, category: str, run: _Run) -> bool:
    """``RUNNING -> FAILED``. False when the request was already terminal."""
    envelope = failure_envelope(category, item.locale, item.correlation_id)
    try:
        deps.store.update(
            Update(
                key=request_key(item.request_id),
                set={
                    "status": "FAILED",
                    "finishedAt": iso(deps.clock.now()),
                    "failure": to_wire(envelope),
                    "failureCategory": category,
                    **_result_fields(run),
                },
                condition=Cond("attr_eq", "status", "RUNNING"),
            )
        )
    except ConditionFailed:
        return False
    return True


def _set_attempt(deps: WorkerDeps, request_id: str, attempt: int) -> bool:
    try:
        deps.store.update(
            Update(
                key=request_key(request_id),
                set={"attempt": attempt},
                condition=Cond("attr_eq", "status", "RUNNING"),
            )
        )
    except ConditionFailed:
        return False
    return True


def _completed(
    deps: WorkerDeps,
    item: PlanningRequestItem,
    status: str,
    category: str,
    run: _Run,
    started: datetime,
) -> None:
    """The one final line with exactly the 7.1 fields."""
    rejected = len(run.rejections)
    deps.log(
        COMPLETED_EVENT,
        requestId=item.request_id,
        correlationId=item.correlation_id,
        projectId=item.project_id,
        sourceScenarioVersionId=item.source_scenario_version_id,
        goal=item.goal,
        locale=item.locale,
        callerRole=item.caller_role or "UNKNOWN",
        status=status,
        failureCategory=category,
        attempts=len(run.history),
        modelId=run.model_id or "NONE",
        inputTokens=run.input_tokens,
        outputTokens=run.output_tokens,
        toolCallCounts=dict(run.tool_calls),
        agentLatencyMs=run.agent_latency_ms,
        totalLatencyMs=max(0, int((deps.clock.now() - started).total_seconds() * 1000)),
        candidateCountKept=run.kept if status == "SUCCEEDED" else 0,
        candidateCountRejected=rejected,
    )


def _process(event: WorkerEvent, deps: WorkerDeps, item: PlanningRequestItem) -> None:
    started = deps.clock.now()
    deadline = datetime.fromtimestamp(started.timestamp() + WORKER_TIMEOUT_SECONDS, started.tzinfo)
    run = _Run()
    try:
        index = deps.index_loader.load(item.project_id, item.area_id, item.base_network_revision_id)
    except IndexUnavailable:
        run.history.append(AttemptOutcome("INDEX_UNAVAILABLE"))
        _fail(deps, item, "INDEX_UNAVAILABLE", run)
        _completed(deps, item, "FAILED", "INDEX_UNAVAILABLE", run, started)
        return
    payload = build_agent_payload(item, event.note)  # one payload for every attempt (6.3)
    while True:
        step = next_step(run.history)
        if isinstance(step, Retry):
            if run.history and not _set_attempt(deps, item.request_id, len(run.history) + 1):
                _completed(deps, item, "FAILED", "REQUEST_TIMEOUT", run, started)
                return
            run.history.append(_attempt(deps, payload, event, item, index, run, deadline))
            continue
        if isinstance(step, Persist):
            guard = run.last_guard
            assert guard is not None and guard.proposal is not None
            result = persist(
                store=deps.store,
                artifacts=deps.artifacts,
                item=item,
                proposal=guard.proposal,
                result_fields=_result_fields(run),
                now=deps.clock.now(),
            )
            if result.outcome == "SUCCEEDED":
                _completed(deps, item, "SUCCEEDED", NO_FAILURE, run, started)
            elif result.outcome == "PERSIST_FAILED":
                _fail(deps, item, "PERSIST_FAILED", run)
                _completed(deps, item, "FAILED", "PERSIST_FAILED", run, started)
            elif result.outcome == "STRANDED_ARTIFACT":
                # The request reached a terminal state elsewhere; its object stays hidden.
                _completed(deps, item, "FAILED", "STRANDED_ARTIFACT", run, started)
            else:  # PROJECT_DELETING: status unchanged, nothing published
                _completed(deps, item, "RUNNING", "PROJECT_DELETING", run, started)
            return
        assert isinstance(step, Fail)
        terminal_here = _fail(deps, item, step.category, run)
        category = step.category if terminal_here else "REQUEST_TIMEOUT"
        _completed(deps, item, "FAILED", category, run, started)
        return


def handle(raw_event: Mapping[str, Any], deps: WorkerDeps) -> None:
    """Process one asynchronous worker event."""
    event = WorkerEvent.model_validate(dict(raw_event))
    raw_item = deps.store.get(f"PLANREQ#{event.request_id}", "META")
    if raw_item is None or raw_item.get("projectId") != event.project_id:
        deps.log("planning.worker.skipped", failureCategory="DUPLICATE_EVENT")
        return
    try:
        item = load_planning_request(raw_item)
    except CorruptItem:
        deps.log("planning.worker.skipped", failureCategory="INTERNAL_ERROR")
        return
    if not _start(deps, item.request_id):
        deps.log(
            "planning.worker.skipped",
            requestId=item.request_id,
            correlationId=item.correlation_id,
            failureCategory="DUPLICATE_EVENT",
        )
        return
    try:
        _process(event, deps, item)
    except Exception:
        _fail_unhandled(deps, item)
        raise


def _fail_unhandled(deps: WorkerDeps, item: PlanningRequestItem) -> None:
    """Best-effort ``RUNNING -> FAILED`` / ``INTERNAL_ERROR`` before re-raising for the DLQ."""
    envelope = to_error_envelope(
        ContractIssues("INTERNAL_ERROR", ()), item.correlation_id, FAILURE_MESSAGE[item.locale]
    )
    try:
        deps.store.update(
            Update(
                key=request_key(item.request_id),
                set={
                    "status": "FAILED",
                    "finishedAt": iso(deps.clock.now()),
                    "failure": to_wire(envelope),
                },
                condition=Cond("attr_eq", "status", "RUNNING"),
            )
        )
    except (ConditionFailed, StoreUnavailable):
        pass


# --------------------------------------------------------------------------- Lambda wiring


_DEPS: dict[str, WorkerDeps] = {}


def _build_deps() -> WorkerDeps:  # pragma: no cover - live path only
    """Environment names ``PROJECTS_TABLE``, ``ARTIFACT_BUCKET``, ``PLANNING_RUNTIME_ARN``
    (IR-015 amendment). Region from the Lambda environment."""
    import boto3

    from simtj_planning_agent.api.handler import SystemClock, UlidIds
    from simtj_planning_agent.api.store import BotoPlanningStore, S3ArtifactStore
    from simtj_planning_agent.logging import configure_stdout_logger, configure_third_party_loggers
    from simtj_planning_agent.worker.invoke import BotoRuntimeInvoker, default_client_factory

    configure_stdout_logger()
    configure_third_party_loggers()
    artifacts = S3ArtifactStore(boto3.client("s3"), os.environ["ARTIFACT_BUCKET"])
    return WorkerDeps(
        store=BotoPlanningStore(boto3.client("dynamodb"), os.environ["PROJECTS_TABLE"]),
        artifacts=artifacts,
        runtime=BotoRuntimeInvoker(default_client_factory, os.environ["PLANNING_RUNTIME_ARN"]),
        index_loader=S3NetworkIdIndexLoader(artifacts),
        wording=CausalWordingList.load(),
        clock=SystemClock(),
        ids=UlidIds(),
    )


def lambda_handler(event: dict[str, Any], _context: object) -> None:  # pragma: no cover
    """``live`` path: only runs inside a deployed Lambda. Never invoked by the test suite."""
    if "deps" not in _DEPS:
        _DEPS["deps"] = _build_deps()
    handle(event, _DEPS["deps"])
