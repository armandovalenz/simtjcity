"""Caller identity for AI Helper memory namespaces (pure).

The identity comes only from the caller's access token, never from the request body. The
AgentCore Runtime JWT authorizer verifies the token's signature before the runtime runs, and
every read tool sends the same token to the SimTJ API, which verifies it again. This module
therefore only reads the ``sub`` claim and does not verify a signature itself.

The memory ``actorId`` joins the project and a hash of ``sub``, so one actor space is one
(project, caller) pair. Nothing is shared across projects or callers, and the raw ``sub`` never
appears in a namespace or a log.
"""

import base64
import hashlib
import re
from typing import Any, Final

from simtj_contracts import load_json

_PROJECT_ID: Final = re.compile(r"prj-[a-z0-9][a-z0-9-]{0,47}")
_SUBJECT: Final = re.compile(r"[A-Za-z0-9._:@|-]{1,256}")


class InvalidIdentity(ValueError):
    """The token has no usable ``sub`` claim."""


def _claims(token: str) -> dict[str, Any]:
    parts = token.split(".")
    if len(parts) != 3:
        raise InvalidIdentity("token is not a JWT")
    try:
        raw = base64.urlsafe_b64decode(parts[1] + "=" * (-len(parts[1]) % 4))
        claims = load_json(raw.decode("utf-8"))
    except (ValueError, UnicodeDecodeError) as error:
        raise InvalidIdentity("token payload is unreadable") from error
    if not isinstance(claims, dict):
        raise InvalidIdentity("token payload is not an object")
    return claims


def token_claims(access_token: str) -> dict[str, Any]:
    """The decoded claims of the access token (unverified here; see the module docstring)."""
    return _claims(access_token)


def caller_subject(access_token: str) -> str:
    """The ``sub`` claim of the caller's access token."""
    subject = _claims(access_token).get("sub")
    if not isinstance(subject, str) or _SUBJECT.fullmatch(subject) is None:
        raise InvalidIdentity("token has no valid sub claim")
    return subject


def actor_id(project_id: str, subject: str) -> str:
    """``<projectId>-u-<32 hex>``: stable per (project, caller), safe in a namespace."""
    if _PROJECT_ID.fullmatch(project_id) is None:
        raise InvalidIdentity("bad project id")
    digest = hashlib.sha256(f"{project_id}\n{subject}".encode()).hexdigest()[:32]
    return f"{project_id}-u-{digest}"
