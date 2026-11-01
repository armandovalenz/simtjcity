"""TEMPORARY hand mirror of TS constants used by the validation adapter.

DELETE THIS MODULE in task 4.2. ``tools/python-constants.ts`` then writes
``_generated/constants.py`` from the TS values (design "Python constants generation"), and
``validation.py`` / ``refinements.py`` import from there instead. Until then this file
mirrors, by hand and in TS declaration order:

- ``src/constants/bounds.ts``: ``MAX_MESSAGE_LENGTH``, ``MAX_FIELD_ERRORS``,
  ``MAX_JSON_POINTER_LENGTH``
- ``src/errors/codes.ts``: ``ERROR_CODES``, ``ERROR_CODE_TABLE``, ``FIELD_ERROR_CODES``,
  ``SCHEMA_ISSUE_CODES``, ``FIELD_ERROR_ENTRY_CODES``
- ``src/errors/adapter.ts``: ``FIELD_CODE_RULES``, ``FIELD_ERROR_MESSAGES`` and the
  top-level default messages

``test_constants_mirror.py`` reads the TS sources and fails when this mirror drifts.
``FIELD_ERROR_MESSAGES`` and ``TOP_LEVEL_MESSAGES`` are not in the design's list of
generated constants; task 4.2 should add them so the message templates have one source.
"""

from types import MappingProxyType

MAX_MESSAGE_LENGTH = 500
MAX_FIELD_ERRORS = 50
MAX_JSON_POINTER_LENGTH = 512

ERROR_CODES: tuple[str, ...] = (
    "VALIDATION_ERROR",
    "UNSUPPORTED_SCHEMA_VERSION",
    "PAYLOAD_TOO_LARGE",
    "UNAUTHENTICATED",
    "FORBIDDEN",
    "NOT_FOUND",
    "VERSION_CONFLICT",
    "IDEMPOTENCY_CONFLICT",
    "CONFLICTING_OPERATIONS",
    "UNKNOWN_REFERENCE",
    "NETWORK_REVISION_MISMATCH",
    "PATCH_SET_MISMATCH",
    "INCOMPARABLE_RUNS",
    "RATE_LIMITED",
    "SERVICE_UNAVAILABLE",
    "INTERNAL_ERROR",
    "LAST_ADMIN",
    "USER_NOT_ALLOWLISTED",
    "OD_UNKNOWN_ZONE",
    "OD_BUS_NOT_ALLOWED",
    "OD_SURROUNDING_SELF_PAIR",
    "ZONE_HAS_NO_SOURCE",
    "ZONE_HAS_NO_SINK",
    "TRAFFIC_INPUT_NOT_GATEWAY",
    "ZONE_SET_NOT_READY",
    "ZONE_SET_NETWORK_MISMATCH",
    "ZONE_SET_CHECKSUM_MISMATCH",
    "NETWORK_NOT_READY",
    "NETWORK_CHECKSUM_MISMATCH",
    "NETWORK_PARSE_FAILED",
    "DEMAND_UNROUTABLE_THRESHOLD",
    "DEMAND_EMPTY",
    "DEMAND_TRIP_CAP_EXCEEDED",
    "DEMAND_BUILD_TIMEOUT",
    "DEMAND_TOOL_FAILED",
    "DEMAND_PERSIST_FAILED",
    "ROLE_CONFLICT",
    "EVENT_INVALID",
    "PUBLISH_FAILED",
    "EVENT_SEQUENCE_STALE",
    "TOPIC_ID_INVALID",
    "PROJECT_HAS_ACTIVE_RUNS",
    "PROJECT_DELETION_FAILED",
)


def _row(http: int, retryable: bool) -> MappingProxyType[str, int | bool]:
    return MappingProxyType({"http": http, "retryable": retryable})


ERROR_CODE_TABLE: MappingProxyType[str, MappingProxyType[str, int | bool]] = MappingProxyType(
    {
        "VALIDATION_ERROR": _row(400, False),
        "UNSUPPORTED_SCHEMA_VERSION": _row(400, False),
        "PAYLOAD_TOO_LARGE": _row(413, False),
        "UNAUTHENTICATED": _row(401, False),
        "FORBIDDEN": _row(403, False),
        "NOT_FOUND": _row(404, False),
        "VERSION_CONFLICT": _row(409, False),
        "IDEMPOTENCY_CONFLICT": _row(409, False),
        "CONFLICTING_OPERATIONS": _row(400, False),
        "UNKNOWN_REFERENCE": _row(400, False),
        "NETWORK_REVISION_MISMATCH": _row(409, False),
        "PATCH_SET_MISMATCH": _row(500, False),
        "INCOMPARABLE_RUNS": _row(409, False),
        "RATE_LIMITED": _row(429, True),
        "SERVICE_UNAVAILABLE": _row(503, True),
        "INTERNAL_ERROR": _row(500, False),
        "LAST_ADMIN": _row(409, False),
        "USER_NOT_ALLOWLISTED": _row(404, False),
        "OD_UNKNOWN_ZONE": _row(400, False),
        "OD_BUS_NOT_ALLOWED": _row(400, False),
        "OD_SURROUNDING_SELF_PAIR": _row(400, False),
        "ZONE_HAS_NO_SOURCE": _row(400, False),
        "ZONE_HAS_NO_SINK": _row(400, False),
        "TRAFFIC_INPUT_NOT_GATEWAY": _row(400, False),
        "ZONE_SET_NOT_READY": _row(409, False),
        "ZONE_SET_NETWORK_MISMATCH": _row(409, False),
        "ZONE_SET_CHECKSUM_MISMATCH": _row(500, False),
        "NETWORK_NOT_READY": _row(409, True),
        "NETWORK_CHECKSUM_MISMATCH": _row(500, False),
        "NETWORK_PARSE_FAILED": _row(500, False),
        "DEMAND_UNROUTABLE_THRESHOLD": _row(422, False),
        "DEMAND_EMPTY": _row(422, False),
        "DEMAND_TRIP_CAP_EXCEEDED": _row(400, False),
        "DEMAND_BUILD_TIMEOUT": _row(504, True),
        "DEMAND_TOOL_FAILED": _row(500, False),
        "DEMAND_PERSIST_FAILED": _row(503, True),
        "ROLE_CONFLICT": _row(409, False),
        "EVENT_INVALID": _row(400, False),
        "PUBLISH_FAILED": _row(503, True),
        "EVENT_SEQUENCE_STALE": _row(409, False),
        "TOPIC_ID_INVALID": _row(400, False),
        "PROJECT_HAS_ACTIVE_RUNS": _row(409, False),
        "PROJECT_DELETION_FAILED": _row(503, True),
    }
)

_NOT_RETRYABLE: MappingProxyType[str, bool] = MappingProxyType({"retryable": False})

FIELD_ERROR_CODES: MappingProxyType[str, MappingProxyType[str, bool]] = MappingProxyType(
    {
        code: _NOT_RETRYABLE
        for code in (
            "NOT_A_BOX",
            "INVALID_POLYGON",
            "SELF_INTERSECTING",
            "OUTSIDE_SERVICE_REGION",
            "INTERNAL_ZONE_OUTSIDE_STUDY_AREA",
            "SURROUNDING_ZONE_INSIDE_STUDY_AREA",
            "GATEWAY_EDGE_UNKNOWN",
            "GATEWAY_EDGE_NOT_ON_BOUNDARY",
            "DUPLICATE_ZONE_ID",
            "DUPLICATE_ZONE_NAME",
            "TOO_MANY_ZONES",
            "ZONE_HAS_NO_EDGES",
            "DEMAND_SWITCH_REQUIRED",
            "DEMAND_REVISION_UNCHANGED",
            "OD_BUS_NOT_ALLOWED",
        )
    }
)

SCHEMA_ISSUE_CODES: tuple[str, ...] = (
    "REQUIRED",
    "UNDECLARED_PROPERTY",
    "INVALID_TYPE",
    "INVALID_ENUM",
    "INVALID_FORMAT",
    "OUT_OF_RANGE",
    "TOO_LONG",
    "TOO_SHORT",
    "TOO_MANY_ITEMS",
    "TOO_FEW_ITEMS",
    "DUPLICATE",
    "INVARIANT_VIOLATED",
)

# ERROR_CODES ∪ FIELD_ERROR_CODES ∪ SCHEMA_ISSUE_CODES, deduplicated in that order.
FIELD_ERROR_ENTRY_CODES: tuple[str, ...] = tuple(
    dict.fromkeys((*ERROR_CODES, *FIELD_ERROR_CODES, *SCHEMA_ISSUE_CODES))
)

# Keys keep the TS property names, as the generator will emit them.
FIELD_CODE_RULES: tuple[MappingProxyType[str, str], ...] = (
    MappingProxyType(
        {
            "fieldCode": "OD_BUS_NOT_ALLOWED",
            "schemaIssueCode": "INVALID_ENUM",
            "pointerSuffix": "/vehicleClass",
            "input": "bus",
        }
    ),
    MappingProxyType(
        {
            "fieldCode": "TOO_MANY_ZONES",
            "schemaIssueCode": "TOO_MANY_ITEMS",
            "contract": "ZoneSet",
            "pointer": "/features",
        }
    ),
    MappingProxyType(
        {
            "fieldCode": "TOO_MANY_ZONES",
            "schemaIssueCode": "TOO_MANY_ITEMS",
            "contract": "CreateZoneSetRequest",
            "pointer": "/zones/features",
        }
    ),
)

FIELD_ERROR_MESSAGES: MappingProxyType[str, str] = MappingProxyType(
    {
        "REQUIRED": "This field is required.",
        "UNDECLARED_PROPERTY": "This property is not allowed here.",
        "INVALID_TYPE": "This value has the wrong type.",
        "INVALID_ENUM": "This value is not one of the allowed values.",
        "INVALID_FORMAT": "This value does not have the required format.",
        "OUT_OF_RANGE": "This value is outside the allowed range.",
        "TOO_LONG": "This value is too long.",
        "TOO_SHORT": "This value is too short.",
        "TOO_MANY_ITEMS": "This list has too many items.",
        "TOO_FEW_ITEMS": "This list has too few items.",
        "DUPLICATE": "This value duplicates an earlier entry.",
        "INVARIANT_VIOLATED": "This value breaks a rule of the contract.",
        "NOT_A_BOX": "The boundary must be an axis-aligned rectangle.",
        "INVALID_POLYGON": "The polygon is not valid.",
        "SELF_INTERSECTING": "The polygon intersects itself.",
        "OUTSIDE_SERVICE_REGION": "The geometry lies outside the service region.",
        "INTERNAL_ZONE_OUTSIDE_STUDY_AREA": "An internal zone must lie inside the study area.",
        "SURROUNDING_ZONE_INSIDE_STUDY_AREA": "A surrounding zone must lie outside the study area.",
        "GATEWAY_EDGE_UNKNOWN": "The gateway road segment is not in the network.",
        "GATEWAY_EDGE_NOT_ON_BOUNDARY": (
            "The gateway road segment does not cross the study area boundary."
        ),
        "DUPLICATE_ZONE_ID": "This zone ID is already used.",
        "DUPLICATE_ZONE_NAME": "This zone name is already used.",
        "TOO_MANY_ZONES": "The zone set has too many zones.",
        "ZONE_HAS_NO_EDGES": "The zone has no road segments.",
        "DEMAND_SWITCH_REQUIRED": "A demand switch is required.",
        "DEMAND_REVISION_UNCHANGED": "The demand revision is unchanged.",
        "OD_BUS_NOT_ALLOWED": "Buses come only from scenario transit lines; remove this OD cell.",
        "UNSUPPORTED_SCHEMA_VERSION": "This schemaVersion is not supported by this reader.",
    }
)

GENERIC_FIELD_MESSAGE = "This value is not valid."

TOP_LEVEL_MESSAGES: MappingProxyType[str, str] = MappingProxyType(
    {
        "VALIDATION_ERROR": "The request failed validation.",
        "UNSUPPORTED_SCHEMA_VERSION": "The document schemaVersion is not supported.",
        "CONFLICTING_OPERATIONS": "The patch set contains conflicting operations.",
    }
)

GENERIC_TOP_LEVEL_MESSAGE = "The request could not be completed."
