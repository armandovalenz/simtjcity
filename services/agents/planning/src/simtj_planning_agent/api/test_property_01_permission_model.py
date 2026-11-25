from hypothesis import given

from simtj_planning_agent.testing.access_model import Case, build, cases, expected
from simtj_planning_agent.testing.api_support import call


@given(cases)
def test_property_1_planning_endpoint_access_follows_the_permission_matrix(case: Case) -> None:
    """Feature: ai-planning-agent, Property 1: Planning endpoint access follows the Permission_Matrix
    Validates: Requirements 15.1, 15.4, 15.5, 1.11, 1.12, 1.13, 5.8, 5.9
    """
    world, event = build(case)
    status, out = call(world, event)
    want_status, want_code = expected(case)
    assert status == want_status, (case, out)
    if want_code is not None:
        assert out["code"] == want_code
