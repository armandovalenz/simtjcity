"""AI Helper memory: namespaces, list, clear, the boto3 adapter and the sanitizing session.

AgentCore Memory is mocked: ``InMemoryRecords`` is a FAKE port, ``botocore.stub.Stubber``
checks the adapter's calls, and the session manager's parent write is replaced by a recorder.
"""

from datetime import UTC, datetime
from typing import Any

import boto3
import pytest
from botocore.stub import Stubber
from simtj_contracts import (
    HelperMemoryClearRequest,
    HelperMemoryListRequest,
    parse_contract,
)

from simtj_planning_agent.helper.chat import run_memory_clear, run_memory_list
from simtj_planning_agent.helper.identity import InvalidIdentity, actor_id, caller_subject
from simtj_planning_agent.helper.memory import (
    NAMESPACE_ROOT,
    STRATEGY_NAMESPACE_TEMPLATES,
    clear_memory,
    kind_of,
    list_memory,
)
from simtj_planning_agent.helper.memory_records import BotoMemoryRecords
from simtj_planning_agent.testing.fakes import PROJECT_ID
from simtj_planning_agent.testing.helper_support import (
    CORRELATION_ID,
    SUB_A,
    SUB_B,
    InMemoryRecords,
    helper_api,
    make_deps,
    make_token,
)

MEMORY_ID = "mem-" + "1" * 12  # the API requires 12+ characters
RECORD_ID = "rec-" + "1" * 40  # the API requires 40+ characters
ACTOR_A = actor_id(PROJECT_ID, SUB_A)
ACTOR_B = actor_id(PROJECT_ID, SUB_B)
ACTOR_OTHER_PROJECT = actor_id("prj-other", SUB_A)


def _seed() -> InMemoryRecords:
    records = InMemoryRecords()
    records.add("rec-a-sum", f"{NAMESPACE_ROOT}/{ACTOR_A}/summaries/s1/", "User studies Zona Rio")
    records.add("rec-a-sem", f"{NAMESPACE_ROOT}/{ACTOR_A}/semantic/", "Prefers bus routes")
    records.add("rec-a-pref", f"{NAMESPACE_ROOT}/{ACTOR_A}/preferences/", "Answers in Spanish")
    records.add("rec-b-sem", f"{NAMESPACE_ROOT}/{ACTOR_B}/semantic/", "B secret")
    records.add("rec-p-sem", f"{NAMESPACE_ROOT}/{ACTOR_OTHER_PROJECT}/semantic/", "other project")
    return records


def _list(records: InMemoryRecords, **fields: Any) -> Any:
    request = HelperMemoryListRequest.model_validate({"projectId": PROJECT_ID, **fields})
    return list_memory(records, request, ACTOR_A, CORRELATION_ID)


def test_identity_comes_from_the_token_sub() -> None:
    assert caller_subject(make_token(SUB_A)) == SUB_A
    with pytest.raises(InvalidIdentity):
        caller_subject("nope")
    with pytest.raises(InvalidIdentity):
        caller_subject(make_token("a b"))  # a space is not a valid sub


def test_actor_ids_are_stable_and_scoped() -> None:
    assert actor_id(PROJECT_ID, SUB_A) == ACTOR_A
    assert len({ACTOR_A, ACTOR_B, ACTOR_OTHER_PROJECT}) == 3
    assert SUB_A not in ACTOR_A


def test_strategy_templates_cover_the_long_term_kinds() -> None:
    assert set(STRATEGY_NAMESPACE_TEMPLATES) == {
        "summary",
        "semantic",
        "preference",
        "DELEGATION_RECOMMENDATION",
    }
    assert all("{actorId}" in t for t in STRATEGY_NAMESPACE_TEMPLATES.values())


def test_list_returns_only_the_callers_project_records() -> None:
    response = _list(_seed())
    assert {r.memory_id for r in response.records} == {"rec-a-sum", "rec-a-sem", "rec-a-pref"}
    assert {r.kind for r in response.records} == {"summary", "semantic", "preference"}
    assert response.context_only is True and response.disclosure == "AI"
    assert parse_contract("HelperMemoryListResponse", response.model_dump(by_alias=True)).ok


def test_list_filters_by_kind_and_pages() -> None:
    records = _seed()
    only = _list(records, kind="semantic")
    assert [r.memory_id for r in only.records] == ["rec-a-sem"]
    first = _list(records, limit=2)
    assert len(first.records) == 2 and first.next_cursor is not None
    second = _list(records, limit=2, cursor=first.next_cursor)
    assert len(second.records) == 1 and second.next_cursor is None


def test_list_sanitizes_text_on_the_way_out() -> None:
    records = InMemoryRecords()
    records.add("rec-1", f"{NAMESPACE_ROOT}/{ACTOR_A}/semantic/", "mail me at ana@example.com")
    (record,) = _list(records).records
    assert "ana@example.com" not in record.text


def test_clear_all_deletes_only_the_callers_records() -> None:
    records = _seed()
    request = HelperMemoryClearRequest.model_validate(
        {"projectId": PROJECT_ID, "scope": "ALL", "idempotencyKey": "idem-helper-clear-all"}
    )
    assert clear_memory(records, request, ACTOR_A, CORRELATION_ID).deleted_count == 3
    assert set(records.records) == {"rec-b-sem", "rec-p-sem"}


def test_clear_selected_never_deletes_another_actors_record() -> None:
    records = _seed()
    request = HelperMemoryClearRequest.model_validate(
        {
            "projectId": PROJECT_ID,
            "scope": "SELECTED",
            "recordIds": ["rec-a-sem", "rec-b-sem", "rec-p-sem", "rec-missing"],
            "idempotencyKey": "idem-helper-clear-selected-own",
        }
    )
    assert clear_memory(records, request, ACTOR_A, CORRELATION_ID).deleted_count == 1
    assert "rec-b-sem" in records.records and "rec-p-sem" in records.records


def test_clear_scope_selected_without_ids_is_rejected_by_the_contract() -> None:
    api = helper_api()
    deps, _ = make_deps(api, [])
    result = run_memory_clear(
        {"projectId": PROJECT_ID, "scope": "SELECTED", "idempotencyKey": "idem-helper-clear-sel"},
        make_token(SUB_A),
        CORRELATION_ID,
        deps,
    )
    assert result.status == 400 and result.body["code"] == "VALIDATION_ERROR"


def test_memory_ops_authenticate_the_caller_first() -> None:
    records = _seed()
    deps, _ = make_deps(helper_api(), [], records=records)
    outsider = make_token(SUB_B)  # not a member of the project
    listed = run_memory_list({"projectId": PROJECT_ID}, outsider, CORRELATION_ID, deps)
    cleared = run_memory_clear(
        {"projectId": PROJECT_ID, "scope": "ALL", "idempotencyKey": "idem-helper-clear-all-twice"},
        outsider,
        CORRELATION_ID,
        deps,
    )
    assert listed.status == cleared.status == 404
    assert len(records.records) == 5  # nothing deleted


def test_memory_list_and_clear_through_the_entry_functions() -> None:
    records = _seed()
    deps, _ = make_deps(helper_api(), [], records=records)
    token = make_token(SUB_A)
    listed = run_memory_list({"projectId": PROJECT_ID}, token, CORRELATION_ID, deps)
    assert listed.status == 200 and len(listed.body["records"]) == 3
    cleared = run_memory_clear(
        {"projectId": PROJECT_ID, "scope": "ALL", "idempotencyKey": "idem-helper-clear-all-empty"},
        token,
        CORRELATION_ID,
        deps,
    )
    assert cleared.status == 200 and cleared.body["deletedCount"] == 3


def test_kind_of_ignores_other_actors() -> None:
    assert kind_of(ACTOR_A, [f"{NAMESPACE_ROOT}/{ACTOR_B}/semantic/"]) is None
    assert kind_of(ACTOR_A, [f"{NAMESPACE_ROOT}/{ACTOR_A}/preferences/x"]) == "preference"


# --------------------------------------------------------------------- boto3 adapter


def _client() -> Any:
    return boto3.client(
        "bedrock-agentcore",
        region_name="test-region-1",
        aws_access_key_id="FAKE",
        aws_secret_access_key="FAKE",  # noqa: S106 - inert test credential
    )


def test_adapter_lists_gets_and_deletes_with_the_expected_calls() -> None:
    client = _client()
    when = datetime(2026, 1, 2, tzinfo=UTC)
    summary = {
        "memoryRecordId": RECORD_ID,
        "content": {"text": "hello"},
        "memoryStrategyId": "strat-1",
        "namespaces": [f"{NAMESPACE_ROOT}/{ACTOR_A}/semantic/"],
        "createdAt": when,
        "score": 1.0,
    }
    with Stubber(client) as stub:
        stub.add_response(
            "list_memory_records",
            {"memoryRecordSummaries": [summary], "nextToken": "n1"},
            {"memoryId": MEMORY_ID, "namespace": f"{NAMESPACE_ROOT}/{ACTOR_A}/", "maxResults": 50},
        )
        stub.add_response(
            "get_memory_record",
            {"memoryRecord": {k: v for k, v in summary.items() if k != "score"}},
            {"memoryId": MEMORY_ID, "memoryRecordId": RECORD_ID},
        )
        stub.add_response(
            "delete_memory_record",
            {"memoryRecordId": RECORD_ID},
            {"memoryId": MEMORY_ID, "memoryRecordId": RECORD_ID},
        )
        stub.add_client_error("delete_memory_record", "ResourceNotFoundException")
        port = BotoMemoryRecords(client, MEMORY_ID)
        page = port.list_records(f"{NAMESPACE_ROOT}/{ACTOR_A}/", max_results=50, next_token=None)
        assert page.next_token == "n1" and page.records[0].text == "hello"
        assert port.get_record(RECORD_ID) is not None
        assert port.delete_record(RECORD_ID) is True
        assert port.delete_record(RECORD_ID) is False


# --------------------------------------------------------------------- sanitizing session


def test_session_manager_sanitizes_every_write(monkeypatch: pytest.MonkeyPatch) -> None:
    from bedrock_agentcore.memory.integrations.strands.session_manager import (
        AgentCoreMemorySessionManager,
    )
    from strands.types.session import SessionMessage

    from simtj_planning_agent.helper.session import SanitizingSessionManager

    written: list[Any] = []

    def fake_create(self: Any, session_id: str, agent_id: str, msg: Any, **kw: Any) -> None:
        written.append(msg)

    monkeypatch.setattr(AgentCoreMemorySessionManager, "create_message", fake_create)
    monkeypatch.setattr(AgentCoreMemorySessionManager, "update_message", fake_create)
    manager = SanitizingSessionManager.__new__(SanitizingSessionManager)  # no AWS client built
    message = {
        "role": "user",
        "content": [
            {"text": "<user_context>recalled</user_context>mail ana@example.com token=abc123xyz"}
        ],
    }
    original = SessionMessage.from_message(message, 0)  # type: ignore[arg-type]
    manager.create_message("s", "a", original)
    manager.update_message("s", "a", original)
    for msg in written:
        text = msg.message["content"][0]["text"]
        assert "ana@example.com" not in text and "abc123xyz" not in text
        assert "recalled" not in text
    assert "ana@example.com" in original.message["content"][0]["text"]  # input not mutated
