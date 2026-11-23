"""The Evaluation_Worker Lambda (task 11.6, design "Evaluation_Worker" flow, steps 1 to 10).

The worker reads the evidence as the caller, decides on insufficient or inconsistent data before
any model call, invokes the runtime at most twice, runs the Output_Guard on whatever comes back
and persists the report. It computes no number: deltas come from ``services/comparison``.
"""

import os
from collections.abc import Mapping
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Final

from simtj_evaluation_agent.contracts import (
    ComparisonResult,
    ContractIssues,
    parse_contract,
    to_error_envelope,
    to_wire,
)
from simtj_evaluation_agent.evidence import EvidenceUnavailable, load_evidence
from simtj_evaluation_agent.items import EvaluationRequestItem, parse_request_item
from simtj_evaluation_agent.keys import evaluation_key_pk, evaluation_key_sk, request_pk
from simtj_evaluation_agent.limits import (
    MAX_GUARD_REASONS_RECORDED,
    TOOL_MAX_RESPONSE_BYTES,
)
from simtj_evaluation_agent.ports import ConditionFailed, StoreUnavailable
from simtj_evaluation_agent.tools.ledger import ToolLedger, manifest_digest
from simtj_evaluation_agent.tools.shaping import manifest_summary
from simtj_evaluation_agent.worker.bundle import EvidenceBundle
from simtj_evaluation_agent.worker.consistency import (
    check_evidence_consistency,
    comparison_core_size,
)
from simtj_evaluation_agent.worker.context import ContextConfig, ReportScope, build_guard_context
from simtj_evaluation_agent.worker.deps import WorkerConfig, WorkerDeps
from simtj_evaluation_agent.worker.insufficient import insufficient_data_check
from simtj_evaluation_agent.worker.invoke import (
    AgentInvocationResponse,
    WorkerEvent,
    attempt_timeout_seconds,
    build_agent_payload,
    session_id_for,
)
from simtj_evaluation_agent.worker.persist import PersistInputs, persist, reuse_report
from simtj_evaluation_agent.worker.policy import (
    AttemptOutcome,
    Fail,
    Persist,
    Retry,
    failure_envelope,
    next_step,
)

__all__ = ["WorkerDeps", "handle", "lambda_handler"]

WORKER_BUDGET_SECONDS: Final = 290  # the Lambda timeout (EA-16)
_COMPLETED: Final = "evaluation.request.completed"


@dataclass
class _Run:
    """What the final log line and the request item record about this execution."""

    item: EvaluationRequestItem
    started: datetime
    attempts: int = 0
    input_tokens: int = 0
    output_tokens: int = 0
    agent_latency_ms: int = 0
    status: str = "RUNNING"
    failure_category: str | None = None
    reasons: tuple[str, ...] = ()
    tool_counts: Mapping[str, int] | None = None
    insufficient_count: int | None = None


def _usage(run: _Run) -> dict[str, int]:
    return {
        "attempts": run.attempts,
        "inputTokens": run.input_tokens,
        "outputTokens": run.output_tokens,
        "agentLatencyMs": run.agent_latency_ms,
    }


def _log_completed(run: _Run, deps: WorkerDeps) -> None:
    item = run.item
    elapsed = int((deps.clock.now() - run.started).total_seconds() * 1000)
    fields: dict[str, Any] = {
        "requestId": item.request_id,
        "correlationId": item.correlation_id,
        "projectId": item.project_id,
        "comparisonId": item.comparison_id,
        "goal": item.goal,
        "locale": item.locale,
        "status": run.status,
        "guardRejectReasons": run.reasons,
        "attempts": run.attempts,
        "modelId": deps.config.model_id,
        "promptVersion": deps.config.prompt_version,
        "toolSetVersion": deps.config.tool_set_version,
        "inputTokens": run.input_tokens,
        "outputTokens": run.output_tokens,
        "agentLatencyMs": run.agent_latency_ms,
        "totalLatencyMs": elapsed,
    }
    if run.failure_category:
        fields["failureCategory"] = run.failure_category
    if run.tool_counts is not None:
        fields["toolCallCounts"] = dict(run.tool_counts)
    if run.insufficient_count is not None:
        fields["insufficientRunCount"] = run.insufficient_count
    deps.log(_COMPLETED, **fields)


def _fail(run: _Run, deps: WorkerDeps, category: str) -> None:
    item = run.item
    run.status, run.failure_category = "FAILED", category
    values = {
        "status": "FAILED",
        "finishedAt": deps.clock.now_iso(),
        "failure": to_wire(failure_envelope(category, item.correlation_id)),
        "failureCategory": category,
        "guardRejectReasons": list(run.reasons[:MAX_GUARD_REASONS_RECORDED]),
        "attempt": run.attempts,
        "usage": _usage(run),
    }
    try:
        deps.store.update_item(
            request_pk(item.request_id), "META", values, expect_status=("RUNNING",)
        )
    except ConditionFailed:
        pass  # a request that is no longer RUNNING is terminal: never overwritten


def _fail_insufficient(run: _Run, deps: WorkerDeps, bundle: EvidenceBundle) -> bool:
    runs = insufficient_data_check(bundle)
    if not runs:
        return False
    item = run.item
    run.status, run.insufficient_count = "INSUFFICIENT_DATA", len(runs)
    values = {
        "status": "INSUFFICIENT_DATA",
        "finishedAt": deps.clock.now_iso(),
        "insufficientRuns": [to_wire(r) for r in runs],
        "suggestedAction": "RERUN",
    }
    try:
        deps.store.update_item(
            request_pk(item.request_id), "META", values, expect_status=("RUNNING",)
        )
    except ConditionFailed:
        pass
    return True


def _ledger_matches_bundle(ledger: ToolLedger, bundle: EvidenceBundle) -> bool:
    """8.10: every manifest digest the tools recorded equals the digest of the worker's own copy."""
    for run_id, digest in ledger.manifest_digests.items():
        evidence = bundle.run_evidence(run_id)
        if evidence is None or evidence.manifest is None or evidence.run is None:
            return False
        run = parse_contract("Run", evidence.run)
        manifest = parse_contract("ResultManifest", evidence.manifest)
        if not (run.ok and manifest.ok):
            return False
        if manifest_digest(manifest_summary(run.value, manifest.value)) != digest:
            return False
    return True


def _scope(item: EvaluationRequestItem, report_id: str) -> ReportScope:
    return ReportScope(
        report_id=report_id,
        project_id=item.project_id,
        goal=item.goal,
        locale=item.locale,
        correlation_id=item.correlation_id,
        created_at=item.created_at,
    )


def _classify(
    response: AgentInvocationResponse, config: WorkerConfig, ctx: Any, bundle: EvidenceBundle
) -> tuple[str, tuple[str, ...], Any]:
    """The attempt outcome kind, the guard reasons, and the accepted report (if any)."""
    from simtj_evaluation_agent.guard.guard import guard_report

    if (response.prompt_version, response.tool_set_version) != (
        config.prompt_version,
        config.tool_set_version,
    ):
        return "VERSION_SKEW", (), None
    if response.outcome != "OUTPUT":
        return response.outcome, (), None
    if not _ledger_matches_bundle(response.tool_ledger, bundle):
        return "EVIDENCE_MISMATCH", (), None
    result = guard_report(response.raw_output, ctx, response.tool_ledger)
    if result.report is None:
        return "OUTPUT_REJECTED", result.reasons, None
    return "OUTPUT_ACCEPTED", (), result.report


def _run_attempts(
    run: _Run, deps: WorkerDeps, bundle: EvidenceBundle, ctx: Any, token: str
) -> None:
    item = run.item
    payload = build_agent_payload(item)
    history: list[AttemptOutcome] = []
    while True:
        attempt = len(history) + 1
        run.attempts = attempt
        deps.store.update_item(
            request_pk(item.request_id), "META", {"attempt": attempt}, expect_status=("RUNNING",)
        )
        elapsed = (deps.clock.now() - run.started).total_seconds()
        response = deps.runtime.invoke(
            payload,
            token,
            session_id=session_id_for(item.request_id, attempt),
            timeout_seconds=attempt_timeout_seconds(WORKER_BUDGET_SECONDS - elapsed),
        )
        run.input_tokens += response.usage.input_tokens
        run.output_tokens += response.usage.output_tokens
        run.agent_latency_ms += response.agent_latency_ms
        run.tool_counts = response.tool_ledger.tool_call_counts()
        kind, reasons, report = _classify(response, deps.config, ctx, bundle)
        run.reasons = tuple(reasons)
        history.append(AttemptOutcome(kind))
        step = next_step(history)
        if isinstance(step, Retry):
            continue
        if isinstance(step, Fail):
            _fail(run, deps, step.category)
            return
        assert isinstance(step, Persist) and report is not None
        _persist(run, deps, report)
        return


def _persist(run: _Run, deps: WorkerDeps, report: Any) -> None:
    inputs = PersistInputs(
        usage=_usage(run),
        model_id=deps.config.model_id,
        prompt_version=deps.config.prompt_version,
        tool_set_version=deps.config.tool_set_version,
    )
    result = persist(report, run.item, inputs, deps)
    if result.kind in ("SUCCEEDED", "REUSED"):
        run.status = "SUCCEEDED"
    elif result.kind == "PERSIST_FAILED":
        _fail(run, deps, "PERSIST_FAILED")
    elif result.kind == "PROJECT_DELETING":
        run.failure_category = "PROJECT_DELETING"  # the request status is left unchanged
    else:
        run.failure_category = "STRANDED_ARTIFACT"


def _process(event: WorkerEvent, deps: WorkerDeps, run: _Run) -> None:
    item = run.item
    token = event.access_token
    # 2. Key reuse (EA-6).
    if item.comparison_id is not None and item.evaluation_key is not None:
        holder = deps.store.get_item(
            evaluation_key_pk(item.comparison_id), evaluation_key_sk(item.evaluation_key)
        )
        if holder is not None:
            result = reuse_report(item, holder, deps)
            if result.kind in ("SUCCEEDED", "REUSED"):
                run.status = "SUCCEEDED"
            elif result.kind == "PERSIST_FAILED":
                _fail(run, deps, "PERSIST_FAILED")
            else:
                run.failure_category = "PROJECT_DELETING"
            return
    assert item.comparison_id is not None
    # 3. Evidence, as the caller.
    reader = deps.evidence_factory(token, item.correlation_id)
    loaded = load_evidence(reader, item.comparison_id)
    if isinstance(loaded, EvidenceUnavailable):
        _fail(run, deps, "EVIDENCE_UNAVAILABLE")
        return
    bundle: EvidenceBundle = loaded
    # 4. The comparison's core must fit the tool cap (8.8).
    if comparison_core_size(bundle.comparison) > TOOL_MAX_RESPONSE_BYTES:
        _fail(run, deps, "COMPARISON_TOO_LARGE")
        return
    # 5. Insufficient data: nothing is invoked and no object is written (6.5).
    if _fail_insufficient(run, deps, bundle):
        return
    # 6. Evidence consistency (8.10).
    if check_evidence_consistency(bundle) is not None:
        _fail(run, deps, "EVIDENCE_MISMATCH")
        return
    # 7. Guard context.
    comparison: ComparisonResult = bundle.comparison
    report_id = deps.ids.report_id()
    ctx = build_guard_context(
        _scope(item, report_id),
        bundle,
        ContextConfig(
            model_id=deps.config.model_id,
            prompt_version=deps.config.prompt_version,
            tool_set_version=deps.config.tool_set_version,
        ),
    )
    assert comparison is ctx.comparison
    # 8 and 9. Attempts, then persist or fail.
    _run_attempts(run, deps, bundle, ctx, token)


def handle(event: Mapping[str, Any], deps: WorkerDeps) -> None:
    ev = WorkerEvent.model_validate(event)
    started = deps.clock.now()
    raw = deps.store.get_item(request_pk(ev.request_id), "META")
    if raw is None:
        return
    item = parse_request_item(raw)
    run = _Run(item=item, started=started)
    if item.project_id != ev.project_id:
        return
    # 1. QUEUED → RUNNING. A failed condition is a duplicate or late event.
    try:
        deps.store.update_item(
            request_pk(ev.request_id),
            "META",
            {"status": "RUNNING", "startedAt": deps.clock.now_iso()},
            expect_status=("QUEUED",),
        )
    except ConditionFailed:
        deps.log(
            "evaluation.request.duplicate",
            requestId=item.request_id,
            correlationId=item.correlation_id,
            failureCategory="DUPLICATE_EVENT",
        )
        return
    try:
        _process(ev, deps, run)
    except Exception:
        _best_effort_internal_failure(run, deps)
        raise
    # 10. One completion line.
    _log_completed(run, deps)


def _best_effort_internal_failure(run: _Run, deps: WorkerDeps) -> None:
    envelope = to_error_envelope(
        ContractIssues(code="INTERNAL_ERROR", field_errors=()), run.item.correlation_id
    )
    try:
        deps.store.update_item(
            request_pk(run.item.request_id),
            "META",
            {
                "status": "FAILED",
                "finishedAt": deps.clock.now_iso(),
                "failure": to_wire(envelope),
                "failureCategory": "OUTPUT_REJECTED",
            },
            expect_status=("RUNNING",),
        )
    except (ConditionFailed, StoreUnavailable):
        pass


_DEPS: WorkerDeps | None = None


def _build_deps() -> WorkerDeps:
    """Wire the boto3 adapters from environment variables; the region is never a literal."""
    import boto3

    from simtj_evaluation_agent.api.store import BotoEvaluationStore, S3ArtifactStore
    from simtj_evaluation_agent.evidence import EvidenceReader, load_api_base_url
    from simtj_evaluation_agent.logging import log_event
    from simtj_evaluation_agent.runtime import SystemClock, UlidIdSource
    from simtj_evaluation_agent.versions import PROMPT_VERSION, TOOL_SET_VERSION
    from simtj_evaluation_agent.worker.invoke import BotoRuntimeInvoker, runtime_client_factory

    base_url = load_api_base_url(boto3.client("ssm"), os.environ["API_BASE_URL_PARAMETER"])
    config = WorkerConfig(os.environ["BEDROCK_MODEL_ID"], PROMPT_VERSION, TOOL_SET_VERSION)

    return WorkerDeps(
        store=BotoEvaluationStore(boto3.client("dynamodb"), os.environ["PROJECTS_TABLE"]),
        artifacts=S3ArtifactStore(boto3.client("s3"), os.environ["ARTIFACT_BUCKET"]),
        runtime=BotoRuntimeInvoker(
            runtime_client_factory(),
            os.environ["EVALUATION_RUNTIME_ARN"],
            model_id=config.model_id,
            prompt_version=config.prompt_version,
            tool_set_version=config.tool_set_version,
        ),
        evidence_factory=lambda token, correlation_id: EvidenceReader(
            base_url, token, correlation_id
        ),
        clock=SystemClock(),
        ids=UlidIdSource(),
        log=log_event,
        config=config,
    )


def lambda_handler(event: Mapping[str, Any], _context: object = None) -> None:
    global _DEPS  # noqa: PLW0603 - one container-scoped dependency set
    if _DEPS is None:
        _DEPS = _build_deps()
    handle(event, _DEPS)
