from datetime import UTC, datetime

from hypothesis import given
from hypothesis import strategies as st
from simtj_contracts.strategies import ids, version_ids

from simtj_planning_agent.api.store import load_planning_request, planning_request_item
from simtj_planning_agent.contract_refs import MAX_PLANNING_NOTE_LENGTH, PLANNING_GOALS
from simtj_planning_agent.testing.api_support import TOKEN
from simtj_planning_agent.worker.invoke import build_agent_payload

FIELDS = {
    "requestId",
    "correlationId",
    "projectId",
    "areaId",
    "scenarioId",
    "sourceScenarioVersionId",
    "baseNetworkRevisionId",
    "demandRevisionId",
    "goal",
    "locale",
}


@given(
    request_id=ids("req"),
    project_id=ids("prj"),
    area_id=ids("area"),
    scenario_id=ids("scn"),
    version_id=version_ids(),
    network=ids("net"),
    demand=ids("demand"),
    goal=st.sampled_from(PLANNING_GOALS),
    locale=st.sampled_from(["es-MX", "en-US"]),
    note=st.one_of(st.none(), st.text(min_size=1, max_size=MAX_PLANNING_NOTE_LENGTH)),
)
def test_property_7_the_agent_payload_is_exactly_the_allowed_fields_from_stored_data(
    request_id: str,
    project_id: str,
    area_id: str,
    scenario_id: str,
    version_id: str,
    network: str,
    demand: str,
    goal: str,
    locale: str,
    note: str | None,
) -> None:
    """Feature: ai-planning-agent, Property 7: The agent payload is exactly the allowed fields from stored data
    Validates: Requirements 1.10, 14.2
    """
    item = load_planning_request(
        planning_request_item(
            request_id=request_id,
            project_id=project_id,
            area_id=area_id,
            scenario_id=scenario_id,
            source_scenario_version_id=version_id,
            base_network_revision_id=network,  # the stored version's revisions
            demand_revision_id=demand,
            goal=goal,
            locale=locale,
            created_at=datetime(2026, 11, 1, tzinfo=UTC),
            created_by="sub",
            correlation_id="00000000-0000-4000-8000-000000000001",
            caller_role="simtj-admin",
        )
    )
    wire = build_agent_payload(item, note).wire()
    assert set(wire) == FIELDS | ({"note"} if note else set())
    assert wire["baseNetworkRevisionId"] == network
    assert wire["demandRevisionId"] == demand
    assert wire["locale"] == locale and wire["goal"] == goal
    assert TOKEN not in str(wire) and not {"accessToken", "token"} & set(wire)
