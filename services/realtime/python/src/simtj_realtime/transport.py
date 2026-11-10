"""Transports for the publisher: the boto3 ``iot-data`` client and a labelled in-memory fake."""

import os
from typing import Any, Protocol

import boto3
from botocore.config import Config


class IotDataPortProtocol(Protocol):
    def publish(self, *, topic: str, payload: bytes, qos: int, retain: bool) -> None: ...


class IotDataTransport:
    """IoT Core data-plane publish over HTTPS. The SDK's own retries are off (one attempt, 2 s
    timeouts), so ``RunEventPublisher`` is the only retry loop. The endpoint comes from
    ``IOT_DATA_ENDPOINT`` (gap X-03)."""

    def __init__(self, endpoint: str | None = None, region: str | None = None) -> None:
        raw = endpoint if endpoint is not None else os.environ.get("IOT_DATA_ENDPOINT")
        if raw is None or not raw.strip():
            raise ValueError("IOT_DATA_ENDPOINT is required")
        url = raw if raw.startswith("https://") else f"https://{raw}"
        self._client: Any = boto3.client(
            "iot-data",
            endpoint_url=url,
            region_name=region,
            config=Config(retries={"max_attempts": 1}, connect_timeout=2, read_timeout=2),
        )

    def publish(self, *, topic: str, payload: bytes, qos: int, retain: bool) -> None:
        self._client.publish(topic=topic, qos=qos, retain=retain, payload=payload)


class MemoryTransport:
    """LABELLED FAKE: records publishes in memory. It is never a real IoT Core delivery."""

    is_fake = True

    def __init__(self) -> None:
        self.calls: list[dict[str, Any]] = []

    def publish(self, *, topic: str, payload: bytes, qos: int, retain: bool) -> None:
        self.calls.append({"topic": topic, "payload": payload, "qos": qos, "retain": retain})
