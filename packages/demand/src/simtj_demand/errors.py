"""Builder errors (design "Errors").

Every failure the builder raises is a ``BuilderError`` with a top-level code from
``ERROR_CODES`` and a message from the fixed catalogue below. ``retryable`` is never chosen
here: it always comes from ``ERROR_CODE_TABLE`` (data-contracts RF-15). Messages never carry
tool output or request content (requirement 5.5), so a planted string cannot reach a caller.
Pure module: no I/O.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Any, Final

from simtj_contracts import ERROR_CODE_TABLE, FIELD_ERROR_CODES, MAX_FIELD_ERRORS, ErrorEnvelope
from simtj_contracts._generated.constants import ERROR_CODES, SCHEMA_ISSUE_CODES
from simtj_contracts.validation import (
    ContractIssues,
    FieldIssue,
    field_error_message,
)
from simtj_contracts.validation import (
    to_error_envelope as _contract_to_error_envelope,
)

OD_BUS_NOT_ALLOWED: Final = "OD_BUS_NOT_ALLOWED"
VALIDATION_ERROR: Final = "VALIDATION_ERROR"

# Tools whose name may appear in a DEMAND_TOOL_FAILED message. Anything else is not echoed.
KNOWN_TOOLS: Final[frozenset[str]] = frozenset({"od2trips", "duarouter", "netconvert", "sumo"})

# Fixed message catalogue for the codes the builder raises (design "Codes raised by the builder").
MESSAGES: Final[Mapping[str, str]] = {
    "VALIDATION_ERROR": "The demand request failed validation.",
    "UNSUPPORTED_SCHEMA_VERSION": "The demand request schemaVersion is not supported.",
    "OD_BUS_NOT_ALLOWED": "Buses come only from transit lines; remove the bus OD cells.",
    "OD_UNKNOWN_ZONE": "An OD cell refers to a zone that is not in the zone set.",
    "OD_SURROUNDING_SELF_PAIR": "A surrounding zone cannot be both origin and destination.",
    "ZONE_HAS_NO_SOURCE": "A zone with demand as origin has no usable source.",
    "ZONE_HAS_NO_SINK": "A zone with demand as destination has no usable sink.",
    "TRAFFIC_INPUT_NOT_GATEWAY": "A traffic input refers to a road segment that is not a gateway.",
    "ZONE_SET_NOT_READY": "The zone set is missing or not ready.",
    "ZONE_SET_NETWORK_MISMATCH": "The zone set belongs to a different network revision.",
    "ZONE_SET_CHECKSUM_MISMATCH": "A zone set artifact does not match its recorded checksum.",
    "NETWORK_NOT_READY": "The study area network is not ready.",
    "NETWORK_CHECKSUM_MISMATCH": "A network artifact does not match its recorded checksum.",
    "NETWORK_PARSE_FAILED": "The network could not be read.",
    "DEMAND_UNROUTABLE_THRESHOLD": "Too many trips cannot be routed on this network.",
    "DEMAND_EMPTY": "The request produces no routable trips.",
    "DEMAND_TRIP_CAP_EXCEEDED": "The request produces more trips than the allowed maximum.",
    "DEMAND_BUILD_TIMEOUT": "The demand build did not finish in time.",
    "DEMAND_TOOL_FAILED": "A SUMO tool failed while building the demand.",
    "DEMAND_PERSIST_FAILED": "The demand revision could not be stored.",
    "INTERNAL_ERROR": "The demand build failed unexpectedly.",
}
GENERIC_MESSAGE: Final = "The demand build failed."


def message_for(code: str, details: Mapping[str, Any] | None = None) -> str:
    """The catalogue message of ``code``. Only ``DEMAND_TOOL_FAILED`` may name a (known) tool."""
    if code == "DEMAND_TOOL_FAILED" and details is not None:
        tool = details.get("tool")
        if isinstance(tool, str) and tool in KNOWN_TOOLS:
            return f"The SUMO tool {tool} failed while building the demand."
    return MESSAGES.get(code, GENERIC_MESSAGE)


@dataclass(frozen=True)
class BuilderIssue:
    """One field-level problem. ``path`` is an RFC 6901 JSON Pointer."""

    code: str
    path: str | None
    message: str

    def __post_init__(self) -> None:
        known = set(ERROR_CODES) | set(FIELD_ERROR_CODES) | set(SCHEMA_ISSUE_CODES)
        if self.code not in known:
            raise ValueError("unknown issue code")


def make_issue(code: str, path: str | None = None) -> BuilderIssue:
    """An issue with the fixed contract message of ``code``."""
    return BuilderIssue(code=code, path=path, message=field_error_message(code))


def _sorted_truncated(issues: Sequence[BuilderIssue]) -> tuple[BuilderIssue, ...]:
    ordered = sorted(issues, key=lambda i: (i.path or "", i.code))
    return tuple(ordered[:MAX_FIELD_ERRORS])


def top_level_code(issues: Sequence[BuilderIssue], *, layer_code: str) -> str:
    """Requirements 11.15 and 11.16 (SD-7). ``issues`` must be non-empty.

    * every issue is ``OD_BUS_NOT_ALLOWED`` -> ``OD_BUS_NOT_ALLOWED``
    * a ``OD_BUS_NOT_ALLOWED`` issue plus any other issue -> ``VALIDATION_ERROR``
    * no ``OD_BUS_NOT_ALLOWED`` issue -> ``layer_code``
    """
    if not issues:
        raise ValueError("issues must be non-empty")
    bus = [i for i in issues if i.code == OD_BUS_NOT_ALLOWED]
    if not bus:
        return layer_code
    return OD_BUS_NOT_ALLOWED if len(bus) == len(issues) else VALIDATION_ERROR


class BuilderError(Exception):
    """A builder failure: a top-level code, sorted bounded issues and optional details."""

    code: str
    issues: tuple[BuilderIssue, ...]
    details: dict[str, Any] | None

    def __init__(
        self,
        code: str,
        issues: Sequence[BuilderIssue] = (),
        details: Mapping[str, Any] | None = None,
    ) -> None:
        if code not in ERROR_CODES:
            raise ValueError("code is not in ERROR_CODES")
        super().__init__(message_for(code, details))
        self.code = code
        # The top-level code was computed by the caller before truncation (11.16).
        self.issues = _sorted_truncated(issues)
        self.details = dict(details) if details is not None else None

    @property
    def message(self) -> str:
        return message_for(self.code, self.details)

    @property
    def retryable(self) -> bool:
        return bool(ERROR_CODE_TABLE[self.code]["retryable"])

    @property
    def http_status(self) -> int:
        return int(ERROR_CODE_TABLE[self.code]["http"])


def to_error_envelope(err: BuilderError, correlation_id: str) -> ErrorEnvelope:
    """The ``ErrorEnvelope`` of ``err``. It never carries a ``demandRevisionId`` (10.6)."""
    issues = ContractIssues(
        code=err.code,
        field_errors=tuple(
            FieldIssue(path=i.path or "", code=i.code, message=i.message) for i in err.issues
        ),
    )
    return _contract_to_error_envelope(issues, correlation_id, err.message)


def to_build_failure(err: BuilderError) -> dict[str, Any]:
    """``DemandBuild.failure``: ``{code, message, retryable, details?}`` in wire form."""
    failure: dict[str, Any] = {
        "code": err.code,
        "message": err.message,
        "retryable": err.retryable,
    }
    if err.details:
        failure["details"] = dict(err.details)
    return failure
