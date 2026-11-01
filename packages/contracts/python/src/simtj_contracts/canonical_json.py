"""Canonical JSON (RFC 8785, JCS) through ``rfc8785`` (17.5, 21.2).

Twin of TS ``canonicalJson`` (``canonicalize``); both return the JCS text, so canonical
comparisons and run fingerprints agree across languages.
"""

from typing import Any

import rfc8785


def canonical_json(value: Any) -> str:
    """JCS serialization of a JSON value.

    ``rfc8785`` raises for NaN, infinities and integers outside the IEEE 754 safe range
    (``rfc8785.CanonicalizationError`` subclasses) and for unsupported types.
    """
    return rfc8785.dumps(value).decode("utf-8")
