"""Idempotency decisions over the geo Idempotency_Record shape (task 3.4, 1.9, 1.10).

Written from the design, not copied from the planning package. A record is
``IDEMP#<sub>`` / ``KEY#<key>`` with a 24 h TTL; an expired record counts as absent.
"""

import hashlib
from collections.abc import Mapping
from datetime import datetime
from enum import Enum
from typing import Any

from simtj_evaluation_agent.contracts import (
    MAX_IDEMPOTENCY_KEY_LENGTH,
    MIN_IDEMPOTENCY_KEY_LENGTH,
    canonical_json,
)

IDEMPOTENCY_TTL_SECONDS = 24 * 60 * 60


class IdempotencyDecision(Enum):
    PROCEED = "PROCEED"
    REPLAY = "REPLAY"
    CONFLICT = "CONFLICT"


def request_hash(route_key: str, path_params: Mapping[str, str], raw_body: bytes) -> str:
    """SHA-256 over route key, path parameters and the raw body."""
    material = canonical_json({"routeKey": route_key, "pathParameters": dict(path_params)})
    digest = hashlib.sha256()
    digest.update(material.encode("utf-8"))
    digest.update(b"\x00")
    digest.update(raw_body)
    return digest.hexdigest()


def idempotency_key_valid(key: object) -> bool:
    return (
        isinstance(key, str)
        and MIN_IDEMPOTENCY_KEY_LENGTH <= len(key) <= MAX_IDEMPOTENCY_KEY_LENGTH
    )


def decide_idempotency(
    existing: Mapping[str, Any] | None, hash_of_request: str, now: datetime
) -> IdempotencyDecision:
    """PROCEED when absent or expired, REPLAY on the same hash, CONFLICT on a different one.

    ``existing`` carries ``requestHash`` and ``expiresAt`` (epoch seconds, DynamoDB TTL).
    """
    if existing is None:
        return IdempotencyDecision.PROCEED
    expires_at = existing.get("expiresAt")
    if isinstance(expires_at, int | float) and expires_at <= now.timestamp():
        return IdempotencyDecision.PROCEED
    if existing.get("requestHash") == hash_of_request:
        return IdempotencyDecision.REPLAY
    return IdempotencyDecision.CONFLICT
