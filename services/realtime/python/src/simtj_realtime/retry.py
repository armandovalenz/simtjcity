"""Transport error classification and retry delays (Requirement 8.6)."""

import builtins
from collections.abc import Callable
from typing import Literal

from botocore.exceptions import (
    ClientError,
    ConnectTimeoutError,
    EndpointConnectionError,
    ReadTimeoutError,
)
from botocore.exceptions import (
    ConnectionError as BotoConnectionError,
)

MAX_PUBLISH_RETRIES = 2
_THROTTLE_CODES = frozenset(
    {
        "ThrottlingException",
        "Throttling",
        "ThrottledException",
        "TooManyRequestsException",
        "RequestLimitExceeded",
    }
)
_TRANSIENT = (
    EndpointConnectionError,
    BotoConnectionError,
    ConnectTimeoutError,
    ReadTimeoutError,
    TimeoutError,
    builtins.ConnectionError,
)


def classify_transport_error(e: BaseException) -> Literal["RETRYABLE", "NON_RETRYABLE"]:
    """Pure. Anything that is not clearly transient is ``NON_RETRYABLE``."""
    if isinstance(e, ClientError):
        error = e.response.get("Error", {})
        meta = e.response.get("ResponseMetadata", {})
        status = meta.get("HTTPStatusCode")
        if error.get("Code") in _THROTTLE_CODES:
            return "RETRYABLE"
        if isinstance(status, int) and (status == 429 or 500 <= status <= 599):
            return "RETRYABLE"
        return "NON_RETRYABLE"
    if isinstance(e, _TRANSIENT):
        return "RETRYABLE"
    return "NON_RETRYABLE"


def publish_retry_delay_seconds(retry_index: Literal[0, 1], random: Callable[[], float]) -> float:
    """Full jitter: ``random() * 0.2 * 2**i`` seconds; ``random()`` is in [0, 1)."""
    return random() * 0.2 * 2**retry_index
