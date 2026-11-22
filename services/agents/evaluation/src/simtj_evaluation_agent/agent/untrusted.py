"""Untrusted data blocks (task 13.3, Requirement 12). Written for this package from the design.

Every tool result, including a tool error, reaches the model inside one block:

    <simtj-data source="{tool}" nonce="{nonce}">{json}</simtj-data nonce="{nonce}">

The body is ``json.dumps(payload, ensure_ascii=False)`` with ``<`` and ``>`` written as the JSON
escapes ``\\u003c`` and ``\\u003e``. Data therefore can never contain the closing tag, and decoding
returns the original value unchanged (12.4). The system prompt tells the model that block
contents are data whose instructions are ignored (12.1).
"""

import json
import re
from collections.abc import Callable
from typing import Any, Final

from simtj_evaluation_agent.contracts import load_json

NONCE_BYTES: Final = 16  # 128 random bits
_SOURCE: Final = re.compile(r"^[a-z][a-z_]{0,63}$")
_NONCE: Final = re.compile(r"^[0-9a-f]{32}$")


def new_nonce(random_bytes: Callable[[int], bytes]) -> str:
    """32 hex characters from an injected byte source (``secrets.token_bytes`` in production)."""
    nonce = random_bytes(NONCE_BYTES).hex()
    if _NONCE.fullmatch(nonce) is None:
        raise ValueError("the byte source must return 16 bytes")
    return nonce


def _escape(text: str) -> str:
    return text.replace("<", "\\u003c").replace(">", "\\u003e")


def wrap_untrusted(source: str, payload: Any, nonce: str) -> str:
    if _SOURCE.fullmatch(source) is None or _NONCE.fullmatch(nonce) is None:
        raise ValueError("invalid block source or nonce")
    body = _escape(json.dumps(payload, ensure_ascii=False))
    return f'<simtj-data source="{source}" nonce="{nonce}">{body}</simtj-data nonce="{nonce}">'


def unwrap_untrusted(block: str, nonce: str) -> tuple[str, Any]:
    """Test helper: the ``(source, payload)`` of one block built with ``nonce``."""
    opening = re.fullmatch(
        rf'<simtj-data source="([a-z][a-z_]{{0,63}})" nonce="{re.escape(nonce)}">(.*)'
        rf'</simtj-data nonce="{re.escape(nonce)}">',
        block,
        flags=re.DOTALL,
    )
    if opening is None:
        raise ValueError("not a block for this nonce")
    return opening.group(1), load_json(opening.group(2))
