"""Untrusted data blocks (Requirement 11; design "Untrusted data blocks").

Every tool result and the Planning_Note reach the model inside

    <simtj-data source="{source}" nonce="{nonce}">{json}</simtj-data nonce="{nonce}">

The body is ``json.dumps(payload, ensure_ascii=False)`` with every ``<`` and ``>`` written as
``\\u003c`` and ``\\u003e``. JSON has no ``<`` outside strings, so the body can never contain a
tag, and decoding returns the original text unchanged (11.4). The nonce is 128 random bits per
attempt from an injected source. Pure: no clock, no ``os``.
"""

import json
import re
from collections.abc import Callable, Mapping
from typing import Any, Final

from simtj_contracts import load_json

NONCE_BYTES: Final = 16  # 128 bits
_NONCE: Final = re.compile(r"[0-9a-f]{32}")
_SOURCE: Final = re.compile(r"[a-z][a-z0-9_]{0,63}")


class UntrustedBlockError(ValueError):
    pass


def new_nonce(random_bytes: Callable[[int], bytes]) -> str:
    """32 lowercase hex characters from ``random_bytes(16)`` (``os.urandom`` in production)."""
    raw = random_bytes(NONCE_BYTES)
    if len(raw) != NONCE_BYTES:
        raise UntrustedBlockError("nonce source returned the wrong length")
    return raw.hex()


def _body(payload: str | Mapping[str, Any] | Any) -> str:
    text = json.dumps(payload, ensure_ascii=False, separators=(",", ":"), sort_keys=True)
    return text.replace("<", "\\u003c").replace(">", "\\u003e")


def wrap_untrusted(source: str, payload: str | Mapping[str, Any] | Any, nonce: str) -> str:
    """One block for ``payload``; ``source`` names the tool or ``note``."""
    if not _SOURCE.fullmatch(source):
        raise UntrustedBlockError("bad source name")
    if not _NONCE.fullmatch(nonce):
        raise UntrustedBlockError("bad nonce")
    return (
        f'<simtj-data source="{source}" nonce="{nonce}">'
        f"{_body(payload)}"
        f'</simtj-data nonce="{nonce}">'
    )


def unwrap_untrusted(block: str, nonce: str) -> tuple[str, Any]:
    """Test helper: ``(source, payload)`` of a block made by ``wrap_untrusted``."""
    opening = re.compile(rf'<simtj-data source="([a-z][a-z0-9_]{{0,63}})" nonce="{nonce}">')
    match = opening.match(block)
    closing = f'</simtj-data nonce="{nonce}">'
    if match is None or not block.endswith(closing):
        raise UntrustedBlockError("not a block for this nonce")
    body = block[match.end() : len(block) - len(closing)]
    return match.group(1), load_json(body)
