"""Fixed runner message templates keyed by ``detailCode`` (design "Runner messages").

A message is a template with placeholders. A placeholder accepts only an ID that matches the
contract ID patterns or a SUMO ID (printable ASCII except ``/``, so a path can never match), or
a non-negative integer count. Tool stderr, exception text and file paths never reach a message,
a report, an event or a Run item (requirements 8.7, 15.5).
"""

from __future__ import annotations

import re
from typing import Any, Final

from simtj_contracts._generated.constants import ID_PATTERNS, MAX_MESSAGE_LENGTH

# SumoId: the same pattern as the contract (printable ASCII 0x21-0x7E except "/").
SUMO_ID_RE: Final[re.Pattern[str]] = re.compile(r"[!-.0-~]{1,128}")
_OP_ID_RE: Final[re.Pattern[str]] = re.compile(ID_PATTERNS["op"])

# placeholder name -> kind ("sumo", "op" or "int")
PLACEHOLDER_KINDS: Final[dict[str, str]] = {
    "routeId": "sumo",
    "fromStopId": "sumo",
    "toStopId": "sumo",
    "stopId": "sumo",
    "edgeId": "sumo",
    "junctionId": "sumo",
    "vtypeId": "sumo",
    "vehicleId": "sumo",
    "phaseId": "sumo",
    "opId": "op",
    "otherOpId": "op",
    "index": "int",
    "requested": "int",
    "routed": "int",
    "unroutable": "int",
}

# detailCode -> template. ``TRANSIT_UNROUTABLE`` and ``BASE_ROUTE_INVALID`` have two templates
# each, picked by ``template_variant``.
TEMPLATES: Final[dict[str, str]] = {
    "INPUT_ARTIFACT_MISSING": "A run input artifact is missing.",
    "INPUT_CHECKSUM_MISMATCH": "A run input artifact does not match its recorded checksum.",
    "RUN_INPUT_INVALID": "The run input manifest is not valid.",
    "TRANSIT_UNROUTABLE": (
        "Transit route {routeId} (operation {opId}) has no bus path between stops "
        "{fromStopId} and {toStopId}."
    ),
    "TRANSIT_UNROUTABLE/BASE": (
        "Transit route {routeId} has no bus path between stops {fromStopId} and {toStopId}."
    ),
    "BASE_ROUTE_INVALID": "Base transit route {routeId} at entry {index} is invalid.",
    "BASE_ROUTE_INVALID/NO_ID": "Base transit route entry {index} is invalid.",
    "BASE_ROUTE_INVALID/NO_INDEX": "The base transit routes are not a list.",
    "BASE_ROUTE_DUPLICATE": "Base transit route {routeId} appears twice (entry {index}).",
    "STOP_UNPLACEABLE": "Stop {stopId} cannot be placed on a bus lane.",
    "DIRECTION_TARGET_INVALID": (
        "Direction operation {opId} targets road segment {edgeId}, which is not valid."
    ),
    "SIGNAL_CONFLICT": (
        "Signal operation {opId} conflicts with direction operation {otherOpId} "
        "at intersection {junctionId}."
    ),
    "SIGNAL_TARGET_UNKNOWN": (
        "Signal operation {opId} targets an unknown phase at intersection {junctionId}."
    ),
    "SIGNAL_CONFLICT/REMOVED": (
        "Signal operation {opId} targets intersection {junctionId}, whose traffic signal "
        "is removed by operation {otherOpId}."
    ),
    "SIGNAL_CONFLICT/TOPOLOGY": (
        "Signal operations {opId} and {otherOpId} both change whether intersection "
        "{junctionId} has a traffic signal."
    ),
    "SIGNAL_TARGET_INVALID": (
        "Traffic signal operation {opId} cannot be applied at intersection {junctionId}."
    ),
    "SIGNAL_CONFLICT/CLUSTER": (
        "Signal operation {opId} targets intersection {junctionId}, which shares a joined "
        "traffic signal that operation {otherOpId} changes, so its signal timing is rebuilt."
    ),
    "OPERATION_UNSUPPORTED": "Operation {opId} has a type that the simulation does not support.",
    "UNROUTABLE_OVER_LIMIT": (
        "Too many demand trips are unroutable: {unroutable} of {requested} requested "
        "({routed} routed)."
    ),
    "DEMAND_BUS_VTYPE": "Demand vehicle type {vtypeId} is a bus, which demand cannot contain.",
    "DEMAND_UNKNOWN_VTYPE": "Demand vehicle type {vtypeId} is not a known vehicle class.",
    "DEMAND_UNKNOWN_VTYPE/VEHICLE": (
        "Demand vehicle {vehicleId} has a vehicle type that is not a known vehicle class."
    ),
    "DEMAND_XML_INVALID": "A demand file is not valid XML.",
    "SUMO_VERSION_MISMATCH": "The SUMO version does not match the version pinned in this image.",
    "NETCONVERT_FAILED": "The road network could not be rebuilt.",
    "CANDIDATE_LOCATION_CHANGED": "The rebuilt road network changed its projection or offset.",
    "CANDIDATE_ID_DRIFT": (
        "The rebuilt road network has road segments that the patch set does not explain."
    ),
    "CANDIDATE_SIGNAL_MISMATCH": (
        "The rebuilt road network does not have the traffic signals the patch set asks for."
    ),
    "SUMO_FAILED": "The simulation stopped with an error.",
    "SIGNAL_PROGRAM_REJECTED": (
        "The simulation could not load the traffic signal changes of operation {opId}."
    ),
    "NO_ARRIVALS": "No vehicle reached its destination before the run ended.",
    "OUTPUT_INCONSISTENT": "The simulation outputs disagree with each other.",
    "SIGNAL_OUTPUT_INVALID": "The traffic signal output is missing or not valid.",
    "SIGNAL_EXPORT_TOO_LARGE": "The traffic signal output is too large to store.",
    "WALL_CLOCK_LIMIT": "The run reached its wall-clock limit.",
    "UPLOAD_FAILED": "A run output could not be stored.",
    "DEMAND_DEPART_OUTSIDE_WINDOW": (
        "Demand vehicle {vehicleId} departs before the start of the demand time window."
    ),
}


class MessageError(ValueError):
    """A template, placeholder or value is not acceptable. The value is never echoed."""


def _check_value(name: str, value: Any) -> str:
    kind = PLACEHOLDER_KINDS.get(name)
    if kind is None:
        raise MessageError("unknown placeholder")
    if kind == "int":
        if isinstance(value, bool) or not isinstance(value, int) or value < 0:
            raise MessageError("placeholder must be a non-negative integer")
        return str(value)
    if not isinstance(value, str):
        raise MessageError("placeholder must be a string")
    pattern = _OP_ID_RE if kind == "op" else SUMO_ID_RE
    if pattern.fullmatch(value) is None:
        raise MessageError("placeholder is not an ID")
    return value


_FIELD_RE: Final[re.Pattern[str]] = re.compile(r"\{([A-Za-z]+)\}")


def render_message(template_key: str, **values: Any) -> str:
    """Render ``TEMPLATES[template_key]``. Every placeholder is validated first.

    Raises ``MessageError`` for an unknown key, a missing or extra placeholder, or a value that
    is not an ID or a non-negative integer.
    """
    template = TEMPLATES.get(template_key)
    if template is None:
        raise MessageError("unknown message template")
    names = set(_FIELD_RE.findall(template))
    if set(values) != names:
        raise MessageError("placeholders do not match the template")
    checked = {name: _check_value(name, values[name]) for name in names}
    text = _FIELD_RE.sub(lambda m: checked[m.group(1)], template)
    return text[:MAX_MESSAGE_LENGTH]


def detail_code_of(template_key: str) -> str:
    """``TRANSIT_UNROUTABLE/BASE`` -> ``TRANSIT_UNROUTABLE``."""
    return template_key.split("/", 1)[0]


# Patterns of text that must never leave the service (8.7). A line that matches any of them is
# removed whole: a partial redaction could leave a usable fragment. Mirrors ``LEAK_PATTERNS`` of
# ``services/simulation/src/errors/safe-error.ts``.
_LEAK_PATTERNS: Final[tuple[re.Pattern[str], ...]] = tuple(
    re.compile(p, flags)
    for p, flags in (
        (r"^\s*at\s+\S", 0),  # stack frame
        (r"\(\S*:\d+(:\d+)?\)", 0),  # frame location
        (r'Traceback \(most recent call last\)|^\s*File ".*", line \d+', 0),
        (r"(?:[A-Za-z]:\\|/)(?:[\w.@~-]+[\\/])+[\w.@~-]*", 0),  # file path
        (r"\barn:aws[\w-]*:", re.IGNORECASE),  # ARN
        (r"\d{12}", 0),  # account ID
        (r"\bsimtj-[a-z0-9.-]+", re.IGNORECASE),  # bucket names
        (r"https?://", re.IGNORECASE),  # URLs, presigned ones included
        (r"X-Amz-", re.IGNORECASE),
        (r"\beyJ[\w-]*\.[\w-]+\.[\w-]*", 0),  # JWT-shaped
    )
)
GENERIC_FAILURE_MESSAGE: Final[str] = "The run failed."


def sanitize_failure_message(text: str) -> str:
    """Second line of defence for a stored failure message: drop leaking lines, then truncate
    to ``MAX_MESSAGE_LENGTH``. Messages normally come from the fixed templates above."""
    kept = " ".join(
        line
        for line in re.split(r"\r\n|\n|\r", text)
        if not any(pattern.search(line) for pattern in _LEAK_PATTERNS)
    )
    kept = re.sub(r"\s+", " ", kept).strip()
    bounded = kept[:MAX_MESSAGE_LENGTH].strip()
    return bounded or GENERIC_FAILURE_MESSAGE
