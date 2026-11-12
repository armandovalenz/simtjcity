"""Idempotency decision for ``POST`` admissions (Requirements 1.7, 1.8, 9.3).

The Python twin of the geo gate (``services/api/src/idempotency/gate.ts``): the same record
shape ``IDEMP#<sub>`` / ``KEY#<key>``, the same request hash, a 24 h TTL, and an expired record
counts as absent because TTL deletion is lazy. Planning only ever writes ``COMPLETED``
records, so there is no lock or takeover state here. Pure: the clock is a parameter.
"""

import hashlib
import json
from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any, Literal

from simtj_planning_agent.contract_refs import (
    MAX_IDEMPOTENCY_KEY_LENGTH,
    MIN_IDEMPOTENCY_KEY_LENGTH,
)

IDEMPOTENCY_TTL_SECONDS = 86_400  # 24 h, also the record TTL


@dataclass(frozen=True, slots=True)
class IdemRecord:
    """A stored Idempotency_Record (only the ``COMPLETED`` state exists for planning)."""

    request_hash: str
    status: int
    body: str
    expires_at: int  # Unix epoch seconds


@dataclass(frozen=True, slots=True)
class IdemDecision:
    kind: Literal["PROCEED", "REPLAY", "CONFLICT"]
    status: int | None = None
    body: str | None = None


PROCEED = IdemDecision("PROCEED")
CONFLICT = IdemDecision("CONFLICT")


def _utf16_key(text: str) -> bytes:
    return text.encode("utf-16-be", errors="surrogatepass")


def request_hash(route_key: str, path_params: Mapping[str, str], raw_body: bytes) -> str:
    """SHA-256 hex over the route key, path parameters sorted by name, and the raw body.

    Byte-compatible with the geo ``requestHash``: ``JSON.stringify([routeKey, params])``,
    one ``\\n``, then the raw body bytes.
    """
    params = sorted(path_params.items(), key=lambda kv: _utf16_key(kv[0]))
    head: Any = [route_key, [[k, v] for k, v in params]]
    encoded = json.dumps(head, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    return hashlib.sha256(encoded + b"\n" + raw_body).hexdigest()


def idempotency_key_valid(key: str | None) -> bool:
    """16 to 128 characters (data-contracts 19.5); length counted in UTF-16 units as in JS."""
    if not isinstance(key, str):
        return False
    units = len(key.encode("utf-16-le", errors="surrogatepass")) // 2
    return MIN_IDEMPOTENCY_KEY_LENGTH <= units <= MAX_IDEMPOTENCY_KEY_LENGTH


def decide_idempotency(
    existing: IdemRecord | None, request_hash_value: str, now: int
) -> IdemDecision:
    """``PROCEED`` (no live record), ``REPLAY`` (same request) or ``CONFLICT`` (other request).

    ``now`` is Unix epoch seconds; a record with ``expires_at < now`` counts as absent.
    """
    if existing is None or existing.expires_at < now:
        return PROCEED
    if existing.request_hash != request_hash_value:
        return CONFLICT
    return IdemDecision("REPLAY", status=existing.status, body=existing.body)
