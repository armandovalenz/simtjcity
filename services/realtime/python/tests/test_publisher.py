import json
from typing import Any

import boto3
from botocore.stub import Stubber
from helpers import foreign_documents, load_fixture
from simtj_realtime import (
    IotDataTransport,
    MemoryTransport,
    PublishTarget,
    RunEventPublisher,
    prepare_publish,
)
from simtj_realtime.transport import IotDataTransport as Transport

TARGET = PublishTarget(env="dev", project_id="prj-zona")
CORR = "99999999-9999-4999-8999-999999999999"
STAGE = load_fixture("valid", "run-event", "1.0.0", "stage.json")
TELEMETRY = load_fixture("valid", "run-event", "1.0.0", "telemetry.json")


def make(transport: Any = None, **kw: Any) -> tuple[RunEventPublisher, Any, list[str], list[float]]:
    transport = transport or MemoryTransport()
    logs: list[str] = []
    sleeps: list[float] = []
    publisher = RunEventPublisher(
        transport,
        sleep=sleeps.append,
        random=lambda: 0.5,
        clock=lambda: 0.0,
        log=logs.append,
        new_correlation_id=lambda: CORR,
        **kw,
    )
    return publisher, transport, logs, sleeps


def test_happy_path_stage_goes_to_events_topic() -> None:
    publisher, transport, _, _ = make()
    result = publisher.publish(STAGE, TARGET)
    assert result.ok
    assert result.topic == "simtj/dev/projects/prj-zona/runs/run-zonario01/events"
    assert transport.calls[0]["qos"] == 1
    assert transport.calls[0]["retain"] is False


def test_telemetry_goes_to_telemetry_topic() -> None:
    publisher, transport, _, _ = make()
    assert publisher.publish(TELEMETRY, TARGET).topic.endswith("/telemetry")  # type: ignore[union-attr]


def test_trajectory_chunk_is_event_invalid() -> None:
    publisher, transport, _, _ = make()
    for doc in foreign_documents():
        result = publisher.publish(doc, TARGET)
        assert not result.ok
        assert result.error is not None
        assert result.error["code"] == "EVENT_INVALID"
        assert result.error["retryable"] is False
    assert transport.calls == []


def test_payload_too_large_with_lowered_limit() -> None:
    prepared = prepare_publish(TELEMETRY, TARGET, lambda: CORR, 100)
    assert not prepared.ok
    assert prepared.error is not None
    assert prepared.error["code"] == "PAYLOAD_TOO_LARGE"


def test_bad_env_is_topic_id_invalid() -> None:
    prepared = prepare_publish(STAGE, PublishTarget("prod", "prj-zona"), lambda: CORR)
    assert prepared.error is not None
    assert prepared.error["code"] == "TOPIC_ID_INVALID"


def test_stale_sequence_is_suppressed() -> None:
    publisher, transport, _, _ = make()
    publisher.publish(STAGE, TARGET)
    again = publisher.publish(STAGE, TARGET)
    assert again.error is not None
    assert again.error["code"] == "EVENT_SEQUENCE_STALE"
    assert len(transport.calls) == 1


class Flaky:
    def __init__(self, errors: list[BaseException]) -> None:
        self.errors = errors
        self.calls = 0

    def publish(self, **_: Any) -> None:
        self.calls += 1
        if self.errors:
            raise self.errors.pop(0)


def test_retries_then_publish_failed_and_logs_attempts() -> None:
    from botocore.exceptions import ConnectTimeoutError

    flaky = Flaky([ConnectTimeoutError(endpoint_url="x")] * 3)
    publisher, _, logs, sleeps = make(flaky)
    result = publisher.publish(STAGE, TARGET)
    assert result.error is not None
    assert result.error["code"] == "PUBLISH_FAILED"
    assert result.error["retryable"] is True
    assert flaky.calls == 3
    assert sleeps == [0.1, 0.2]
    assert json.loads(logs[0])["attempts"] == 3


def test_non_retryable_is_internal_error_after_one_attempt() -> None:
    flaky = Flaky([ValueError("nope")])
    publisher, _, _, sleeps = make(flaky)
    result = publisher.publish(STAGE, TARGET)
    assert result.error is not None
    assert result.error["code"] == "INTERNAL_ERROR"
    assert flaky.calls == 1
    assert sleeps == []


def test_never_raises_on_garbage_or_failing_logger() -> None:
    publisher = RunEventPublisher(MemoryTransport(), log=lambda _l: 1 / 0)
    assert not publisher.publish(None, TARGET).ok  # type: ignore[arg-type]
    assert not publisher.publish({"a": object()}, TARGET).ok


def test_iot_data_transport_against_a_stubber(monkeypatch: Any) -> None:
    # Fake credentials and no profile files: the test must not depend on the developer's AWS setup.
    monkeypatch.setenv("AWS_ACCESS_KEY_ID", "testing")
    monkeypatch.setenv("AWS_SECRET_ACCESS_KEY", "testing")
    monkeypatch.setenv("AWS_CONFIG_FILE", "/dev/null")
    monkeypatch.setenv("AWS_SHARED_CREDENTIALS_FILE", "/dev/null")
    transport = Transport(endpoint="abc-ats.iot.us-west-2.amazonaws.com", region="us-west-2")
    client = transport._client
    with Stubber(client) as stubber:
        stubber.add_response(
            "publish", {}, {"topic": "a/b", "qos": 1, "retain": False, "payload": b"{}"}
        )
        transport.publish(topic="a/b", payload=b"{}", qos=1, retain=False)
        stubber.assert_no_pending_responses()
    assert boto3 is not None
    assert IotDataTransport is Transport


def test_iot_data_transport_requires_endpoint(monkeypatch: Any) -> None:
    import pytest

    monkeypatch.delenv("IOT_DATA_ENDPOINT", raising=False)
    with pytest.raises(ValueError, match="IOT_DATA_ENDPOINT"):
        Transport()
