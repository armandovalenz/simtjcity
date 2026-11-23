"""Shared generators and the expected-outcome model for Properties 1 to 3 (test support).

The model is written from ``PERMISSION_MATRIX`` and the rules of Requirement 15, not from the
handler, so the properties compare two independent descriptions.
"""

from dataclasses import dataclass
from typing import Any

from hypothesis import strategies as st

from simtj_planning_agent.api.store import planning_request_item
from simtj_planning_agent.contract_refs import PERMISSION_MATRIX, ROLES
from simtj_planning_agent.testing.api_support import (
    OTHER_SUB,
    SUB,
    World,
    body,
    get_event,
    post_event,
)
from simtj_planning_agent.testing.fakes import (
    AREA_ID,
    DEMAND_REVISION_ID,
    NETWORK_REVISION_ID,
    PROJECT_ID,
    SCENARIO_ID,
    VERSION_ID,
    seed_area,
    seed_member,
    seed_project,
    seed_scenario,
    seed_version,
)

EXISTING_REQUEST = "req-seeded-0001"


@dataclass(frozen=True)
class Case:
    role: Any  # one of ROLES, None, or a foreign value
    member: bool
    project_state: str  # "present" | "missing" | "deleting"
    endpoint: str  # "POST" | "GET"
    created_by_caller: bool
    planted: bool  # role values planted in headers, query and body


roles = st.one_of(
    st.sampled_from(ROLES),
    st.none(),
    st.sampled_from(["admin", "Admin", "simtj-superuser", ""]),
)

cases = st.builds(
    Case,
    role=roles,
    member=st.booleans(),
    project_state=st.sampled_from(["present", "missing", "deleting"]),
    endpoint=st.sampled_from(["POST", "GET"]),
    created_by_caller=st.booleans(),
    planted=st.booleans(),
)


def expected(case: Case) -> tuple[int, str | None]:
    """(status, code) from the Permission_Matrix model; ``None`` code for an allowed call."""
    if case.role not in ROLES:
        return 403, "FORBIDDEN"
    visible = case.project_state == "present" and (case.role == ROLES[0] or case.member)
    if not visible:
        return 404, "NOT_FOUND"
    if PERMISSION_MATRIX[case.role]["proposal.request"] != "ALLOW":
        return 403, "FORBIDDEN"
    if case.endpoint == "POST" and case.planted:
        # The planted body field grants nothing; the strict CreatePlanningRequest contract
        # rejects it as an unknown field (1.1), after access was decided from the token only.
        return 400, "VALIDATION_ERROR"
    return (202 if case.endpoint == "POST" else 200), None


def build(case: Case) -> tuple[World, dict[str, Any]]:
    """A world for the case and the event to send."""
    world = World()
    if case.project_state != "missing":
        seed_project(world.store, deleting=case.project_state == "deleting")
    seed_area(world.store)
    seed_scenario(world.store)
    seed_version(world.store)
    if case.member:
        seed_member(world.store, SUB)
    world.store.raw_put(
        planning_request_item(
            request_id=EXISTING_REQUEST,
            project_id=PROJECT_ID,
            area_id=AREA_ID,
            scenario_id=SCENARIO_ID,
            source_scenario_version_id=VERSION_ID,
            base_network_revision_id=NETWORK_REVISION_ID,
            demand_revision_id=DEMAND_REVISION_ID,
            goal="reduce_travel_time",
            locale="en-US",
            created_at=world.clock.now(),
            created_by=SUB if case.created_by_caller else OTHER_SUB,
            correlation_id="00000000-0000-4000-8000-999999999999",
            caller_role="simtj-scenario-admin",
        )
    )
    planted_headers = {"x-simtj-role": "simtj-admin", "x-cognito-groups": "simtj-admin"}
    headers = planted_headers if case.planted else None
    group = case.role if case.role is not None else None
    if case.endpoint == "POST":
        payload = body(role="simtj-admin") if case.planted else body()
        query = {"role": "simtj-admin"} if case.planted else None
        event = post_event(payload, role=group, headers=headers, query=query)
    else:
        event = get_event(EXISTING_REQUEST, role=group, headers=headers)
        if case.planted:
            event["queryStringParameters"] = {"role": "simtj-admin"}
    return world, event
