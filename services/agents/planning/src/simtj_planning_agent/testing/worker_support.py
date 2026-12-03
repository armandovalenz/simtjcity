"""Builders for Planning_Worker tests (test support, not exported).

Responses here are SYNTHETIC scripted model outputs, labeled as such; they stand in for a model
only so the worker, the Output_Guard and persistence run for real against the FAKES.
"""

import json
from dataclasses import dataclass, field
from typing import Any

from simtj_contracts import GOAL_METRIC

from simtj_planning_agent.guard.assumptions import synthetic_assumption
from simtj_planning_agent.testing.api_support import (
    TOKEN,
    World,
    body,
    call,
    post_event,
    seeded_world,
)
from simtj_planning_agent.testing.fakes import (
    CapturingLogger,
    FakeIndexLoader,
    ScriptedRuntimeInvoker,
)
from simtj_planning_agent.testing.guard_support import TEST_WORDING
from simtj_planning_agent.tools.ledger import ToolLedger
from simtj_planning_agent.worker.handler import WorkerDeps, handle
from simtj_planning_agent.worker.invoke import AgentInvocationResponse, RuntimeAttemptFailed

# Real IDs of the Zona Río reference network (fixtures/zona-rio, read-only).
SIGNAL_JUNCTION = "14073401563"
SIGNAL_PHASE = "phase-0"
SIGNAL_DURATION = 45
SYNTHETIC_MODEL_ID = "synthetic-scripted-model"  # FAKE: not a Bedrock model ID


def good_candidate(
    locale: str, demand_revision_id: str, goal: str, *, candidate_id: str = "cand-a"
) -> dict[str, Any]:
    return {
        "candidateId": candidate_id,
        "operations": [
            {
                "opId": f"op-{candidate_id}",
                "type": "SET_SIGNAL_PHASE",
                "junctionId": SIGNAL_JUNCTION,
                "phaseId": SIGNAL_PHASE,
                "durationSeconds": SIGNAL_DURATION,
            }
        ],
        "rationale": "Consider more green time on the main approach of this crossing.",
        "assumptions": [synthetic_assumption(locale, demand_revision_id)],
        "risks": ["Cross traffic may queue longer at busy times."],
        "expectedDirection": {"metric": GOAL_METRIC[goal], "direction": "DECREASE"},
        "validated": False,
    }


def model_output(candidates: list[dict[str, Any]], **top: Any) -> str:
    doc: dict[str, Any] = {"candidates": candidates, "requiresUserApproval": True}
    doc.update(top)
    return json.dumps(doc, ensure_ascii=False)


def response(
    raw_output: str | None,
    *,
    outcome: str = "OUTPUT",
    tools: tuple[str, ...] = ("get_network_summary", "get_signal_programs"),
    input_tokens: int = 1200,
    output_tokens: int = 300,
) -> AgentInvocationResponse:
    """A SYNTHETIC runtime response with a ledger built by ledger code, not by hand."""
    ledger = ToolLedger()
    for name in tools:
        ledger.record(name, ok=True, result={"truncated": False}, result_bytes=20)
    return AgentInvocationResponse.model_validate(
        {
            "outcome": outcome,
            "rawOutput": raw_output,
            "toolLedger": ledger.to_wire(),
            "usage": {"inputTokens": input_tokens, "outputTokens": output_tokens},
            "modelId": SYNTHETIC_MODEL_ID,
            "promptVersion": "planning-system@1+000000000000",
            "toolSetVersion": "0" * 64,
            "agentLatencyMs": 900,
        }
    )


def failure(category: str) -> RuntimeAttemptFailed:
    return RuntimeAttemptFailed(category)  # type: ignore[arg-type]


@dataclass
class WorkerWorld:
    api: World
    runtime: ScriptedRuntimeInvoker
    index_loader: FakeIndexLoader = field(default_factory=FakeIndexLoader.zona_rio)

    @property
    def deps(self) -> WorkerDeps:
        return WorkerDeps(
            store=self.api.store,
            artifacts=self.api.artifacts,
            runtime=self.runtime,
            index_loader=self.index_loader,
            wording=TEST_WORDING,
            clock=self.api.clock,
            ids=self.api.ids,
        )


def admitted(
    script: list[Any],
    *,
    locale: str = "en-US",
    note: str | None = None,
    goal: str | None = None,
    source_request_id: str | None = None,
) -> tuple[WorkerWorld, dict[str, Any]]:
    """A world with one admitted request and the worker event the API sent."""
    api = seeded_world()
    overrides: dict[str, Any] = {"locale": locale}
    if note is not None:
        overrides["note"] = note
    if goal is not None:
        overrides["goal"] = goal
    if source_request_id is not None:
        overrides["sourceRequestId"] = source_request_id
    status, out = call(api, post_event(body(**overrides)))
    assert status == 202, out
    (event,) = api.worker.events
    assert event["accessToken"] == TOKEN
    return WorkerWorld(api, ScriptedRuntimeInvoker(script)), event


def run_worker(world: WorkerWorld, event: dict[str, Any]) -> CapturingLogger:
    with CapturingLogger() as logs:
        handle(event, world.deps)
    return logs


def stored(world: WorkerWorld, request_id: str) -> dict[str, Any]:
    item = world.api.store.get(f"PLANREQ#{request_id}", "META")
    assert item is not None
    return item
