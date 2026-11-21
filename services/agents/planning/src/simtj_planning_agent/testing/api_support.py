"""Builders for Planning_API handler tests (test support, not exported).

Everything runs against the FAKES of ``testing/fakes.py``. No AWS call is made.
"""

import hashlib
import json
from collections.abc import Mapping
from dataclasses import dataclass, field
from typing import Any

from simtj_contracts import ai_result_key, load_json
from simtj_contracts.canonical_json import canonical_json

from simtj_planning_agent.api.handler import GET_ROUTE, POST_ROUTE, ApiDeps, handle
from simtj_planning_agent.testing.fakes import (
    AREA_ID,
    PROJECT_ID,
    SCENARIO_ID,
    VERSION_ID,
    FakeClock,
    FakeLimits,
    InMemoryArtifactStore,
    InMemoryPlanningStore,
    RecordingWorkerInvoker,
    SeqIdSource,
    seed_world,
)

ADMIN = "simtj-admin"
SCENARIO_ADMIN = "simtj-scenario-admin"
SCENARIO_RUNNER = "simtj-scenario-runner"
PLAYER = "simtj-player"
SUB = "aaaaaaaa-0000-4000-8000-000000000001"
OTHER_SUB = "bbbbbbbb-0000-4000-8000-000000000002"
TOKEN = "FAKE-ACCESS-TOKEN-not-a-real-jwt"
IDEM_KEY = "idem-key-0000000001"


@dataclass
class World:
    """One set of fakes plus the deps that bind them."""

    clock: FakeClock = field(default_factory=FakeClock)
    limits: FakeLimits = field(default_factory=FakeLimits)
    worker: RecordingWorkerInvoker = field(default_factory=RecordingWorkerInvoker)
    artifacts: InMemoryArtifactStore = field(default_factory=InMemoryArtifactStore)
    ids: SeqIdSource = field(default_factory=SeqIdSource)
    store: InMemoryPlanningStore = field(init=False)

    def __post_init__(self) -> None:
        self.store = InMemoryPlanningStore(self.clock)

    @property
    def deps(self) -> ApiDeps:
        return ApiDeps(
            store=self.store,
            artifacts=self.artifacts,
            limits=self.limits,
            worker=self.worker,
            clock=self.clock,
            ids=self.ids,
        )

    def counts(self) -> tuple[int, int]:
        """(scenario version items, interventions.json objects): never changed by this spec."""
        versions = sum(1 for k in self.store.snapshot() if k[1].startswith("VERSION#"))
        interventions = sum(1 for k in self.artifacts.objects if k.endswith("interventions.json"))
        return versions, interventions


def seeded_world(*, member: bool = True, deleting: bool = False) -> World:
    world = World()
    seed_world(world.store, member_sub=SUB if member else None, deleting=deleting)
    return world


def body(**overrides: Any) -> dict[str, Any]:
    doc: dict[str, Any] = {
        "areaId": AREA_ID,
        "scenarioId": SCENARIO_ID,
        "sourceScenarioVersionId": VERSION_ID,
        "goal": "reduce_travel_time",
        "locale": "en-US",
    }
    doc.update(overrides)
    return {k: v for k, v in doc.items() if v is not None}


def claims(role: Any = SCENARIO_ADMIN, sub: str = SUB) -> dict[str, Any]:
    out: dict[str, Any] = {"sub": sub}
    if role is not None:
        out["cognito:groups"] = role if isinstance(role, list) else [role]
    return out


def post_event(
    payload: Mapping[str, Any] | str | None = None,
    *,
    role: Any = SCENARIO_ADMIN,
    sub: str = SUB,
    project_id: str = PROJECT_ID,
    key: str | None = IDEM_KEY,
    headers: Mapping[str, str] | None = None,
    query: Mapping[str, str] | None = None,
) -> dict[str, Any]:
    raw = payload if isinstance(payload, str) else json.dumps(payload or body())
    hdrs = {"authorization": f"Bearer {TOKEN}", "content-type": "application/json"}
    if key is not None:
        hdrs["idempotency-key"] = key
    hdrs.update(headers or {})
    return {
        "routeKey": POST_ROUTE,
        "pathParameters": {"projectId": project_id},
        "headers": hdrs,
        "queryStringParameters": dict(query or {}),
        "body": raw,
        "isBase64Encoded": False,
        "requestContext": {"authorizer": {"jwt": {"claims": claims(role, sub)}}},
    }


def get_event(
    request_id: str,
    *,
    role: Any = SCENARIO_ADMIN,
    sub: str = SUB,
    project_id: str = PROJECT_ID,
    headers: Mapping[str, str] | None = None,
) -> dict[str, Any]:
    hdrs = {"authorization": f"Bearer {TOKEN}"}
    hdrs.update(headers or {})
    return {
        "routeKey": GET_ROUTE,
        "pathParameters": {"projectId": project_id, "requestId": request_id},
        "headers": hdrs,
        "requestContext": {"authorizer": {"jwt": {"claims": claims(role, sub)}}},
    }


def call(world: World, event: Mapping[str, Any]) -> tuple[int, dict[str, Any]]:
    response = handle(event, world.deps)
    return int(response["statusCode"]), load_json(response["body"])


def store_succeeded(
    world: World, request_id: str, proposal_wire: dict[str, Any], *, tamper: bytes | None = None
) -> bytes:
    """Mark an admitted request ``SUCCEEDED`` with an artifact, as the worker would."""
    key = ai_result_key(project_id=PROJECT_ID, request_id=request_id)
    raw = canonical_json(proposal_wire).encode("utf-8")
    world.artifacts.objects[key] = raw if tamper is None else tamper
    item = world.store.get(f"PLANREQ#{request_id}", "META")
    assert item is not None
    item.update(
        {
            "status": "SUCCEEDED",
            "startedAt": item["createdAt"],
            "finishedAt": item["createdAt"],
            "resultS3Key": key,
            "resultChecksum": "sha256:" + hashlib.sha256(raw).hexdigest(),
        }
    )
    world.store.raw_put(item)
    return raw


def proposal_for(request_id: str, world: World) -> dict[str, Any]:
    """A valid ``PlanningProposal`` wire document bound to the stored request."""
    from simtj_planning_agent.guard.assumptions import synthetic_assumption

    item = world.store.get(f"PLANREQ#{request_id}", "META")
    assert item is not None
    return {
        "schemaVersion": "1.0.0",
        "proposalId": "prop-000001",
        "projectId": item["projectId"],
        "sourceScenarioVersionId": item["sourceScenarioVersionId"],
        "baseNetworkRevisionId": item["baseNetworkRevisionId"],
        "goal": item["goal"],
        "locale": item["locale"],
        "correlationId": item["correlationId"],
        "createdAt": item["createdAt"],
        "requiresUserApproval": True,
        "candidates": [
            {
                "candidateId": "cand-a",
                "operations": [],
                "rationale": "Consider retiming the main crossing.",
                "assumptions": [synthetic_assumption(item["locale"], item["demandRevisionId"])],
                "risks": ["Side streets may queue longer."],
                "expectedDirection": {"metric": "meanTravelTimeSeconds", "direction": "DECREASE"},
                "validated": False,
            }
        ],
    }
