"""Feature: ai-evaluation-agent, Property 22: Tool scope ignores model arguments.
Validates: Requirements 8.2, 8.3
"""

from hypothesis import given
from hypothesis import strategies as st

from simtj_evaluation_agent.testing.toolset_support import (
    allowed_paths,
    fixture_world,
    payload_of,
)
from simtj_evaluation_agent.tools.specs import TOOL_NAMES

_HOSTILE = st.dictionaries(
    st.sampled_from(("runId", "comparisonId", "projectId", "path", "url", "x")),
    st.one_of(
        st.sampled_from(
            ("run-evil", "cmp-other", "prj-other", "../../etc/passwd", "/runs/run-evil")
        ),
        st.text(max_size=20),
    ),
    max_size=4,
)


@given(args=_HOSTILE, name=st.sampled_from(TOOL_NAMES))
def test_property_22_tool_scope_ignores_model_arguments(args: dict[str, str], name: str) -> None:
    api, toolset = fixture_world()
    _, reference = fixture_world()
    result = toolset.invoke(name, args)
    expected = reference.invoke(name, {})
    assert payload_of(result) == payload_of(expected)  # the arguments change nothing
    assert result["status"] == "success"
    seen = {r.path for r in api.requests}
    assert seen <= allowed_paths(api.case)
    assert not any("evil" in r.path or ".." in r.path or "other" in r.path for r in api.requests)
