import pytest
from botocore.exceptions import (
    ClientError,
    ConnectTimeoutError,
    EndpointConnectionError,
    ReadTimeoutError,
)
from simtj_realtime.retry import classify_transport_error, publish_retry_delay_seconds


def client_error(code: str, status: int) -> ClientError:
    return ClientError(
        {"Error": {"Code": code}, "ResponseMetadata": {"HTTPStatusCode": status}}, "Publish"
    )


@pytest.mark.parametrize(
    ("error", "expected"),
    [
        (client_error("ThrottlingException", 400), "RETRYABLE"),
        (client_error("Whatever", 429), "RETRYABLE"),
        (client_error("InternalFailure", 503), "RETRYABLE"),
        (client_error("ForbiddenException", 403), "NON_RETRYABLE"),
        (EndpointConnectionError(endpoint_url="https://x"), "RETRYABLE"),
        (ConnectTimeoutError(endpoint_url="https://x"), "RETRYABLE"),
        (ReadTimeoutError(endpoint_url="https://x"), "RETRYABLE"),
        (TimeoutError(), "RETRYABLE"),
        (ConnectionResetError(), "RETRYABLE"),
        (ValueError("x"), "NON_RETRYABLE"),
        (RuntimeError("x"), "NON_RETRYABLE"),
    ],
)
def test_classification(error: BaseException, expected: str) -> None:
    assert classify_transport_error(error) == expected


def test_delays_are_full_jitter() -> None:
    assert publish_retry_delay_seconds(0, lambda: 0.5) == pytest.approx(0.1)
    assert publish_retry_delay_seconds(1, lambda: 0.5) == pytest.approx(0.2)
