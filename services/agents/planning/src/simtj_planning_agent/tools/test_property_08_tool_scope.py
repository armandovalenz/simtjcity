from typing import Any

from hypothesis import given
from hypothesis import strategies as st

from simtj_planning_agent.testing.fakes import (
    AREA_ID,
    DEMAND_REVISION_ID,
    NETWORK_REVISION_ID,
    PROJECT_ID,
    SCENARIO_ID,
)
from simtj_planning_agent.testing.fixture_api import API_BASE, REGION, FixtureApi
from simtj_planning_agent.tools.ledger import ToolLedger
from simtj_planning_agent.tools.simtj_client import SimtjReadClient
from simtj_planning_agent.tools.toolset import TOOL_NAMES, BoundScope, PlanningToolset

CID = "00000000-0000-4000-8000-000000000001"
NONCE = "a" * 32

scopes = st.builds(
    BoundScope,
    project_id=st.sampled_from([PROJECT_ID, "prj-other-project"]),
    area_id=st.sampled_from([AREA_ID, "area-other"]),
    scenario_id=st.sampled_from([SCENARIO_ID, "scn-other"]),
    source_scenario_version_id=st.sampled_from(["v000001", "v000002"]),
    network_revision_id=st.sampled_from([NETWORK_REVISION_ID, "net-other"]),
    demand_revision_id=st.just(DEMAND_REVISION_ID),
    correlation_id=st.just(CID),
)
_values = st.one_of(st.text(max_size=30), st.integers(), st.none(), st.booleans())
model_args = st.dictionaries(
    st.one_of(
        st.sampled_from(["projectId", "areaId", "networkRevisionId", "scenarioId", "runId"]),
        st.text(max_size=12),
    ),
    _values,
    max_size=6,
)


def _run(scope: BoundScope, name: str, args: dict[str, Any]) -> tuple[str, list[tuple[str, ...]]]:
    api = FixtureApi()
    api.add_caller("tok", "sub-1", "simtj-scenario-admin")
    client = SimtjReadClient(API_BASE, "tok", CID, REGION, transport=api.transport())
    result = PlanningToolset(scope, client, ToolLedger(), NONCE).invoke(name, args)  # type: ignore[arg-type]
    requests = [
        (r.method, str(r.url), r.headers.get("authorization", ""), r.headers["x-correlation-id"])
        for r in api.requests
    ]
    return result, requests


@given(name=st.sampled_from(TOOL_NAMES), scope=scopes, args=model_args)
def test_property_8_tool_scope_ignores_model_arguments(
    name: str, scope: BoundScope, args: dict[str, Any]
) -> None:
    """Feature: ai-planning-agent, Property 8: Tool scope ignores model arguments
    Validates: Requirements 2.3
    """
    assert _run(scope, name, args) == _run(scope, name, {})
