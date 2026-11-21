from datetime import UTC, datetime

from hypothesis import given
from hypothesis import strategies as st
from simtj_contracts import to_wire

from simtj_planning_agent.api.store import (
    item_size_bytes,
    load_planning_request,
    planning_request_item,
)
from simtj_planning_agent.contract_refs import (
    MAX_MESSAGE_LENGTH,
    MAX_SUMO_ID_LENGTH,
    PLANNING_GOALS,
    SUPPORTED_LOCALES,
)
from simtj_planning_agent.limits import (
    MAX_REJECTIONS_RECORDED,
    MAX_UNRESOLVED_IDS_RECORDED,
    PLANNING_REQUEST_ITEM_MAX_BYTES,
)
from simtj_planning_agent.worker.policy import FAILURE_MESSAGE, failure_envelope

_TAIL = "z" * 47  # contract ID patterns allow 1 + 47 characters after the prefix


def _id(prefix: str) -> str:
    return f"{prefix}-a{_TAIL}"


# The SumoId alphabet: printable ASCII without "/" (simtj_contracts.strategies.sumo_ids), at the
# contract's maximum length. Unresolved IDs come from schema-valid operations, so they are SumoIds.
_SUMO_ALPHABET = "".join(chr(c) for c in range(0x20, 0x7F) if chr(c) != "/")
sumo_ids = st.text(_SUMO_ALPHABET, min_size=MAX_SUMO_ID_LENGTH, max_size=MAX_SUMO_ID_LENGTH)
REASONS = ("SCHEMA", "UNKNOWN_REFERENCE", "NUMERIC_TOKEN", "NOTE_ECHO", "CAUSAL_WORDING")


@given(
    goal=st.sampled_from(PLANNING_GOALS),
    locale=st.sampled_from(SUPPORTED_LOCALES),
    rejections=st.lists(
        st.tuples(
            st.sampled_from(REASONS),
            st.lists(sumo_ids, max_size=MAX_UNRESOLVED_IDS_RECORDED),
        ),
        max_size=MAX_REJECTIONS_RECORDED,
    ),
    message_char=st.characters(blacklist_categories=("Cs",)),
)
def test_property_26_the_planning_request_item_stays_under_16_kb(
    goal: str, locale: str, rejections: list[tuple[str, list[str]]], message_char: str
) -> None:
    """Feature: ai-planning-agent, Property 26: The Planning_Request item stays under 16 KB
    Validates: Requirements 10.6
    """
    item = planning_request_item(
        request_id=_id("req"),
        project_id=_id("prj"),
        area_id=_id("area"),
        scenario_id=_id("scn"),
        source_scenario_version_id="v999999",
        base_network_revision_id=_id("net"),
        demand_revision_id=_id("demand"),
        goal=goal,
        locale=locale,
        created_at=datetime(2026, 11, 1, tzinfo=UTC),
        created_by="ffffffff-ffff-4fff-8fff-ffffffffffff",
        correlation_id="ffffffff-ffff-4fff-8fff-ffffffffffff",
        caller_role="simtj-scenario-admin",
    )
    failure = to_wire(failure_envelope("OUTPUT_REJECTED", locale, item["correlationId"]))
    failure["message"] = message_char * MAX_MESSAGE_LENGTH  # worst case: the longest message
    assert len(FAILURE_MESSAGE[locale]) <= MAX_MESSAGE_LENGTH
    item.update(
        {
            "status": "FAILED",
            "startedAt": "2026-11-01T00:00:00.000Z",
            "finishedAt": "2026-11-01T00:04:59.999Z",
            "attempt": 2,
            "failure": failure,
            "failureCategory": "OUTPUT_REJECTED",
            "rejections": [
                {
                    "candidateIndex": i,
                    "reason": reason,
                    "unresolvedIds": ids,
                    "unresolvedIdCount": 200,
                }
                for i, (reason, ids) in enumerate(rejections)
            ],
            "modelId": "m" * 64,
            "promptVersion": "planning-system@1+" + "f" * 12,
            "toolSetVersion": "f" * 64,
            "usage": {
                "attempts": 2,
                "inputTokens": 60_000,
                "outputTokens": 60_000,
                "agentLatencyMs": 240_000,
            },
        }
    )
    load_planning_request(item)  # it is a valid item
    assert item_size_bytes(item) < PLANNING_REQUEST_ITEM_MAX_BYTES
    assert not {"proposal", "candidates", "rationale", "note", "rawOutput"} & set(item)
