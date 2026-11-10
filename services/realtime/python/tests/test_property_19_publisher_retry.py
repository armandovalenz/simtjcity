from typing import Any

from botocore.exceptions import (
    ClientError,
    ConnectTimeoutError,
    EndpointConnectionError,
    ReadTimeoutError,
)
from hypothesis import given
from hypothesis import strategies as st
from simtj_realtime import PublishTarget, RunEventPublisher
from strategies import valid_events


def client_error(code: str, status: int) -> ClientError:
    return ClientError(
        {"Error": {"Code": code}, "ResponseMetadata": {"HTTPStatusCode": status}}, "Publish"
    )


RETRYABLE_FAILURES = st.one_of(
    st.just(client_error("ThrottlingException", 400)),
    st.integers(min_value=500, max_value=599).map(lambda s: client_error("InternalFailure", s)),
    st.just(client_error("Throttled", 429)),
    st.just(ConnectTimeoutError(endpoint_url="https://x")),
    st.just(ReadTimeoutError(endpoint_url="https://x")),
    st.just(EndpointConnectionError(endpoint_url="https://x")),
)
NON_RETRYABLE_FAILURES = st.one_of(
    st.integers(min_value=400, max_value=499)
    .filter(lambda s: s != 429)
    .map(lambda s: client_error("ForbiddenException", s)),
    st.just(ValueError("x")),
    st.just(RuntimeError("x")),
    st.just(KeyError("x")),
)
outcome = st.one_of(
    st.tuples(st.just("success"), st.none()),
    st.tuples(st.just("retryable"), RETRYABLE_FAILURES),
    st.tuples(st.just("non_retryable"), NON_RETRYABLE_FAILURES),
)


class Scripted:
    def __init__(self, script: list[tuple[str, Any]]) -> None:
        self.script = script
        self.calls = 0

    def publish(self, **_: Any) -> None:
        kind, error = (
            self.script[self.calls] if self.calls < len(self.script) else ("success", None)
        )
        self.calls += 1
        if kind != "success":
            raise error


def test_property_19_publisher_retries_only_transient_failures_and_never_raises() -> None:
    """Feature: realtime-mqtt, Property 19: The Python publisher retries only transient failures
    and never raises.

    Validates: Requirements 8.6, 8.7
    """

    @given(
        valid_events(),
        st.lists(outcome, min_size=3, max_size=3),
        st.lists(st.floats(min_value=0, max_value=1, exclude_max=True), min_size=2, max_size=2),
    )
    def run(event: dict[str, Any], script: list[tuple[str, Any]], randoms: list[float]) -> None:
        transport = Scripted(script)
        sleeps: list[float] = []
        draws = iter(randoms)
        publisher = RunEventPublisher(
            transport,
            sleep=sleeps.append,
            random=lambda: next(draws, 0.0),
            clock=lambda: 0.0,
            log=lambda _l: None,
            new_correlation_id=lambda: "99999999-9999-4999-8999-999999999999",
        )
        result = publisher.publish(event, PublishTarget("dev", "prj-zona"))  # must not raise

        expected_calls, expected_sleeps, expected = 0, 0, "PUBLISH_FAILED"
        for i, (kind, _) in enumerate(script):
            expected_calls += 1
            if kind == "success":
                expected = "ok"
                break
            if kind == "non_retryable":
                expected = "INTERNAL_ERROR"
                break
            if i < 2:
                expected_sleeps += 1
        assert transport.calls == expected_calls <= 3
        assert len(sleeps) == expected_sleeps
        for i, delay in enumerate(sleeps):
            assert 0 <= delay <= 0.2 * 2**i
        if expected == "ok":
            assert result.ok
        else:
            assert result.error is not None
            assert result.error["code"] == expected
            assert result.error["retryable"] is (expected == "PUBLISH_FAILED")

    run()
