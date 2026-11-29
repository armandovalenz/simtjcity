"""AI Helper test support (not exported). Everything here is a labeled FAKE.

- ``make_token``: a JWT-shaped string with a ``sub`` claim and a FAKE signature.
- ``helper_api``: the Fixture_Api with SYNTHETIC transit routes injected into ``roads.geojson``
  (the committed Zona Río fixture has none).
- ``InMemoryRecords``: a ``MemoryRecordsPort`` FAKE of AgentCore Memory long-term records.
- ``make_deps``: ``HelperDeps`` wired to a SYNTHETIC scripted model, the Fixture_Api and the fake
  records. No Bedrock or AgentCore call is made.
"""

import base64
from collections.abc import Mapping, Sequence
from datetime import UTC, datetime
from typing import Any, Final

from simtj_contracts import load_json
from simtj_contracts.canonical_json import canonical_json

from simtj_planning_agent.helper.chat import HelperDeps
from simtj_planning_agent.helper.memory import RawRecord, RecordPage
from simtj_planning_agent.testing.fakes import AREA_ID, NETWORK_REVISION_ID, PROJECT_ID
from simtj_planning_agent.testing.fixture_api import ZONA_RIO, FixtureApi
from simtj_planning_agent.testing.runtime_support import fixed_bytes, fixture_client_factory
from simtj_planning_agent.testing.scripted_model import ScriptedModel

SUB_A: Final = "aaaaaaaa-0000-4000-8000-00000000000a"
SUB_B: Final = "bbbbbbbb-0000-4000-8000-00000000000b"
CORRELATION_ID: Final = "11111111-2222-3333-4444-555555555555"
SESSION_ID: Final = "session-0123456789abcdef"
IDEMPOTENCY_KEY: Final = "idem-0123456789abcdef"
SIGNALIZED_JUNCTION: Final = "14073401563"  # 39 + 6 + 39 + 6 = 90 s cycle in the fixture
EDGE_ID: Final = "-1018404816"
EDGE_ID_2: Final = "-1020650447"
ROLE_NAMES: Final = (
    "simtj-admin",
    "simtj-scenario-admin",
    "simtj-scenario-runner",
    "simtj-player",
)
ROUTES: Final = {  # SYNTHETIC routes: not real Tijuana transit
    "route-synth-1": {"headway": 12, "stops": ("stop-synth-1", "stop-synth-2")},
    "route-synth-2": {"headway": 20, "stops": ("stop-synth-3",)},
}


def make_token(sub: str, role: str | None = "simtj-scenario-admin") -> str:
    """``role`` goes into ``cognito:groups``; ``None`` omits the claim (no role)."""

    def part(doc: dict[str, Any]) -> str:
        return base64.urlsafe_b64encode(canonical_json(doc).encode()).decode().rstrip("=")

    claims: dict[str, Any] = {"sub": sub}
    if role:
        claims["cognito:groups"] = [role]
    return f"{part({'alg': 'none'})}.{part(claims)}.FAKE-SIGNATURE"


def helper_api(
    *,
    members: Sequence[str] = (SUB_A,),
    route_names: Mapping[str, str] | None = None,
    edge_names: Mapping[str, str] | None = None,
    signal_programs: Mapping[str, Sequence[int]] | None = None,
) -> FixtureApi:
    """``route_names`` / ``edge_names`` override SYNTHETIC names (adversarial tests use them).

    ``signal_programs`` maps a junction id to SYNTHETIC phase durations (``phase-0``, ``phase-1``,
    ...). A junction that is not in the fixture is added as a signalized junction (FAKE data).
    """
    api = FixtureApi()
    for sub in members:
        api.add_caller(make_token(sub), sub, "simtj-scenario-admin")
        for role in ROLE_NAMES:  # the same member, signed in under each Role
            api.add_caller(make_token(sub, role), sub, role)
        api.add_caller(make_token(sub, None), sub, "simtj-player")  # no cognito:groups claim
    path = f"/projects/{PROJECT_ID}/areas/{AREA_ID}/revisions/{NETWORK_REVISION_ID}/roads.geojson"
    doc = load_json((ZONA_RIO / "reference/roads.geojson").read_bytes())
    edge_ids = [f["id"] for f in doc["features"] if f["properties"]["kind"] == "edge"]
    for feature in doc["features"]:
        if feature["id"] in (edge_names or {}):
            feature["properties"]["name"] = (edge_names or {})[feature["id"]]
    for junction_id, durations in (signal_programs or {}).items():
        phases = [{"phaseId": f"phase-{i}", "durationSeconds": d} for i, d in enumerate(durations)]
        found = next((f for f in doc["features"] if f["id"] == junction_id), None)
        if found is None:
            template = next(f for f in doc["features"] if f["properties"]["kind"] == "junction")
            found = {**template, "id": junction_id, "properties": dict(template["properties"])}
            doc["features"].append(found)
        found["properties"] = {**found["properties"], "signalized": True, "signalPhases": phases}
    stop_ids = [s for route in ROUTES.values() for s in route["stops"]]
    doc["features"] += [
        {"id": sid, "properties": {"kind": "stop", "edgeId": edge_ids[i]}}
        for i, sid in enumerate(stop_ids)
    ]
    doc["transitRoutes"] = [
        {
            "routeId": rid,
            "name": (route_names or {}).get(rid, f"Synthetic {rid}"),
            "stopIds": list(r["stops"]),
            "headwayMinutes": r["headway"],
        }
        for rid, r in ROUTES.items()
    ]
    api._files[path] = canonical_json(doc).encode()  # noqa: SLF001 - test support
    return api


class InMemoryRecords:
    """FAKE AgentCore Memory long-term records, keyed by record id."""

    def __init__(self) -> None:
        self.records: dict[str, RawRecord] = {}
        self.deleted: list[str] = []

    def add(self, record_id: str, namespace: str, text: str = "a note") -> None:
        self.records[record_id] = RawRecord(
            record_id, text, (namespace,), datetime(2026, 1, 2, 3, 4, 5, tzinfo=UTC)
        )

    def list_records(
        self, namespace_prefix: str, *, max_results: int, next_token: str | None
    ) -> RecordPage:
        matching = sorted(
            (
                r
                for r in self.records.values()
                if any(n.startswith(namespace_prefix) for n in r.namespaces)
            ),
            key=lambda r: r.record_id,
        )
        start = int(next_token) if next_token else 0
        page = matching[start : start + max_results]
        more = start + max_results < len(matching)
        return RecordPage(tuple(page), str(start + max_results) if more else None)

    def get_record(self, record_id: str) -> RawRecord | None:
        return self.records.get(record_id)

    def delete_record(self, record_id: str) -> bool:
        if record_id not in self.records:
            return False
        del self.records[record_id]
        self.deleted.append(record_id)
        return True


class SessionLog:
    """Captures what the session factory was asked for (sessionId, actorId)."""

    def __init__(self) -> None:
        self.calls: list[tuple[str, str]] = []

    def __call__(self, session_id: str, actor: str) -> None:
        self.calls.append((session_id, actor))


def make_deps(
    api: FixtureApi,
    turns: Sequence[dict[str, Any]],
    records: InMemoryRecords | None = None,
    sessions: SessionLog | None = None,
    usage: tuple[int, int] = (500, 100),
) -> tuple[HelperDeps, ScriptedModel]:
    model = ScriptedModel(turns, usage=usage)
    log = sessions if sessions is not None else SessionLog()
    deps = HelperDeps(
        model=lambda: model,
        client_factory=fixture_client_factory(api),
        session_factory=log,
        memory_port=lambda: records if records is not None else InMemoryRecords(),
        model_id="synthetic-scripted-model",
        random_bytes=fixed_bytes(),
    )
    return deps, model


def chat_request(**overrides: Any) -> dict[str, Any]:
    request: dict[str, Any] = {
        "projectId": PROJECT_ID,
        "areaId": AREA_ID,
        "networkRevisionId": NETWORK_REVISION_ID,
        "sessionId": SESSION_ID,
        "idempotencyKey": IDEMPOTENCY_KEY,
        "message": "What is this road segment?",
        "locale": "en-US",
        "context": {
            "activeTool": "SELECT",
            "selectedEdgeIds": [EDGE_ID],
            "selectedJunctionIds": [],
            "selectedTransitRouteIds": [],
        },
    }
    request.update(overrides)
    return request
