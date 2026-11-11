"""RealtimeEventSink over the LABELLED FAKE MemoryTransport; no real IoT Core."""

from __future__ import annotations

import json

import pytest
from simtj_realtime import MemoryTransport, RunEventPublisher

from simtj_runner.adapters.local import UnavailableEventSink
from simtj_runner.adapters.realtime import RealtimeEventSink
from simtj_runner.task import build_event_sink

# A real event written by the runner (services/simulation/fixtures/outputs/baseline-real).
_EVENT = {
    "correlationId": "50a4ef84-8744-584e-95cf-f1a044695e5d",
    "eventId": "ev-8996b69c0a963a3280b1999c47ba203c",
    "fromStatus": "QUEUED",
    "occurredAt": "2026-11-11T05:59:52.097Z",
    "runId": "run-local-42-d6864ce0",
    "schemaVersion": "1.0.0",
    "sequence": 3000000,
    "toStatus": "PREPARING",
    "type": "run.stage",
}


def test_invalid_event_raises_and_publishes_nothing() -> None:
    transport = MemoryTransport()
    sink = RealtimeEventSink(RunEventPublisher(transport, log=lambda _l: None), "dev")
    with pytest.raises(RuntimeError, match="EVENT_INVALID"):
        sink.publish({"type": "nope"}, project_id="prj-x")
    assert transport.calls == []


def test_valid_event_is_published_to_the_fake_transport() -> None:
    transport = MemoryTransport()
    sink = RealtimeEventSink(RunEventPublisher(transport, log=lambda _l: None), "dev")
    sink.publish(_EVENT, project_id="prj-x")
    assert json.loads(transport.calls[0]["payload"])["runId"] == _EVENT["runId"]
    assert "prj-x" in transport.calls[0]["topic"]


def test_sink_selection_follows_the_endpoint_env(monkeypatch: pytest.MonkeyPatch) -> None:
    # Building the boto3 client needs a region and static credentials; nothing is sent.
    monkeypatch.setenv("AWS_DEFAULT_REGION", "us-west-2")
    monkeypatch.setenv("AWS_ACCESS_KEY_ID", "test")
    monkeypatch.setenv("AWS_SECRET_ACCESS_KEY", "test")  # noqa: S105
    assert isinstance(build_event_sink({}, "dev"), UnavailableEventSink)
    assert isinstance(
        build_event_sink({"IOT_DATA_ENDPOINT": "example-ats.iot.us-west-2.amazonaws.com"}, "dev"),
        RealtimeEventSink,
    )
