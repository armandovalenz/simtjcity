from typing import Any

from hypothesis import given
from hypothesis import strategies as st
from simtj_contracts.canonical_json import canonical_json
from simtj_contracts.validation import load_json
from simtj_realtime import MemoryTransport, PublishTarget, RunEventPublisher
from strategies import foreign_events, mutated_events, valid_events

TARGET = PublishTarget(env="dev", project_id="prj-zona")

call = st.one_of(
    st.tuples(st.just("valid"), valid_events()),
    st.tuples(st.just("valid"), valid_events()),
    st.tuples(st.just("invalid"), mutated_events()),
    st.tuples(st.just("invalid"), foreign_events),
)


def test_property_18_publisher_sends_exactly_the_valid_fresh_events() -> None:
    """Feature: realtime-mqtt, Property 18: The Python publisher sends exactly the valid, fresh
    events to the right topic.

    Validates: Requirements 8.1, 8.2, 8.3, 8.5, 8.8, 8.10, 12.6
    """

    @given(st.lists(call, min_size=1, max_size=12))
    def run(calls: list[tuple[str, dict[str, Any]]]) -> None:
        transport = MemoryTransport()
        publisher = RunEventPublisher(
            transport,
            sleep=lambda _s: None,
            random=lambda: 0.0,
            clock=lambda: 0.0,
            log=lambda _l: None,
            new_correlation_id=lambda: "99999999-9999-4999-8999-999999999999",
        )
        last: dict[str, int] = {}
        for kind, doc in calls:
            before = len(transport.calls)
            result = publisher.publish(doc, TARGET)
            if kind == "invalid":
                assert not result.ok
                assert result.error is not None
                assert result.error["code"] == "EVENT_INVALID"
                assert result.error["retryable"] is False
                supplied = doc.get("correlationId")
                if isinstance(supplied, str) and len(supplied) == 36:
                    assert result.error["correlationId"] == supplied
                assert len(transport.calls) == before
                continue
            topic_kind = "telemetry" if doc["type"] == "run.telemetry" else "events"
            key = f"{doc['runId']}:{topic_kind}"
            if key in last and doc["sequence"] <= last[key]:
                assert result.error is not None
                assert result.error["code"] == "EVENT_SEQUENCE_STALE"
                assert result.error["correlationId"] == doc["correlationId"]
                assert len(transport.calls) == before
                continue
            assert result.ok
            last[key] = doc["sequence"]
            assert len(transport.calls) == before + 1
            sent = transport.calls[before]
            assert sent["qos"] == 1
            assert sent["retain"] is False
            assert sent["topic"].endswith(f"/runs/{doc['runId']}/{topic_kind}")
            assert load_json(sent["payload"]) == doc
            assert sent["payload"].decode() == canonical_json(doc)

    run()
