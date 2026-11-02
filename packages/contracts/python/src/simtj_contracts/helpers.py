"""Pure contract helpers (design DC-17).

``utc_timestamp_to_epoch_millis`` mirrors TS ``utcTimestampToEpochMillis``
(``src/primitives/time.ts``): integer days-from-civil arithmetic over the fields the
``UtcTimestamp`` pattern captures. No ``datetime``, clock or environment module is used, so
both languages return the same number for every accepted string, including dates the
pattern allows but the calendar does not (R-07).
"""

import re

from simtj_contracts._generated.constants import PROJECT_DELETION_RECORD_RETENTION_SECONDS
from simtj_contracts.validation import ContractIssues, ContractValidationError, field_issue

# Same pattern as TS UTC_TIMESTAMP_PATTERN; applied with fullmatch, because Python ``$``
# also matches before a trailing newline.
_UTC_TIMESTAMP_PATTERN = re.compile(
    r"[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])"
    r"T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](\.[0-9]{3})?Z"
)

_MS_PER_SECOND = 1_000
_MS_PER_MINUTE = 60 * _MS_PER_SECOND
_MS_PER_HOUR = 60 * _MS_PER_MINUTE
_MS_PER_DAY = 24 * _MS_PER_HOUR
_MILLIS_FORM_LENGTH = 24  # len("YYYY-MM-DDTHH:MM:SS.mmmZ")


def _days_from_civil(year: int, month: int, day: int) -> int:
    """Days since 1970-01-01 of a proleptic Gregorian date (H. Hinnant); ``//`` floors."""
    y = year - 1 if month <= 2 else year
    era = y // 400
    yoe = y - era * 400  # [0, 399]
    mp = month - 3 if month > 2 else month + 9  # March = 0
    doy = (153 * mp + 2) // 5 + day - 1
    doe = yoe * 365 + yoe // 4 - yoe // 100 + doy
    return era * 146_097 + doe - 719_468


def _epoch_millis_of_valid_timestamp(ts: str) -> int:
    """Epoch milliseconds of a string that already matched the pattern (for refinements)."""
    millis = int(ts[20:23]) if len(ts) == _MILLIS_FORM_LENGTH else 0
    return (
        _days_from_civil(int(ts[0:4]), int(ts[5:7]), int(ts[8:10])) * _MS_PER_DAY
        + int(ts[11:13]) * _MS_PER_HOUR
        + int(ts[14:16]) * _MS_PER_MINUTE
        + int(ts[17:19]) * _MS_PER_SECOND
        + millis
    )


def utc_timestamp_to_epoch_millis(ts: str) -> int:
    """Epoch milliseconds of a UtcTimestamp.

    Raises ``ContractValidationError`` for a non-string or malformed value; the value is
    never included in the message.
    """
    if not isinstance(ts, str):
        issue = field_issue("", "INVALID_TYPE")
    elif _UTC_TIMESTAMP_PATTERN.fullmatch(ts) is None:
        issue = field_issue("", "INVALID_FORMAT")
    else:
        return _epoch_millis_of_valid_timestamp(ts)
    raise ContractValidationError(
        ContractIssues(code="VALIDATION_ERROR", field_errors=(issue,)),
        "invalid UtcTimestamp",
    )


def _expires_at_of_valid_timestamp(finished_at: str) -> int:
    """Expiry Epoch_Seconds of a string that already matched the pattern (for RF-34)."""
    return (
        _epoch_millis_of_valid_timestamp(finished_at) // 1_000
        + PROJECT_DELETION_RECORD_RETENTION_SECONDS
    )


def project_deletion_expires_at(finished_at: str) -> int:
    """The Epoch_Seconds a DELETED project deletion record expires (26.11).

    The twin of TS ``projectDeletionExpiresAt``: the floor of the finished time in seconds
    (milliseconds dropped, the "rounded down" rule of 26.11) plus the retention window.
    Validates ``finished_at`` against the UtcTimestamp pattern through
    ``utc_timestamp_to_epoch_millis`` and raises ``ContractValidationError`` for a malformed
    value, without ever including it in the message. The RF-34 refinement calls the internal
    unchecked variant, because the base shape has already passed.
    """
    return (
        utc_timestamp_to_epoch_millis(finished_at) // 1_000
        + PROJECT_DELETION_RECORD_RETENTION_SECONDS
    )


def is_project_deleting(project: object) -> bool:
    """Whether a project is being deleted (26.12, DC-18); the twin of TS ``isProjectDeleting``.

    Returns ``True`` only when ``deleting`` is the boolean ``True``. An absent ``deleting``
    (the parsed model's ``MISSING`` sentinel, or a plain mapping without the key) is ``False``,
    so an absent field is never confused with a stored ``False``. Accepts either a parsed
    ``Project`` model or a mapping, so a reader does not have to parse first to read the flag.
    """
    if isinstance(project, dict):
        return project.get("deleting") is True
    return getattr(project, "deleting", None) is True


# --- Version / patch set consistency (4.9, 4.10) ---------------------------


class VersionPatchSetError:
    """A version/patch-set mismatch: a stable ``code`` and the JSON Pointer ``path``.

    The twin of the TS ``VersionPatchSetError`` interface. ``code`` is one of
    ``NETWORK_REVISION_MISMATCH`` or ``PATCH_SET_MISMATCH``. A plain value object (no
    external imports) so ``helpers.py`` stays free of any clock or environment module.
    """

    __slots__ = ("code", "path")

    def __init__(self, code: str, path: str) -> None:
        self.code = code
        self.path = path

    def __eq__(self, other: object) -> bool:
        return (
            isinstance(other, VersionPatchSetError)
            and other.code == self.code
            and other.path == self.path
        )

    def __hash__(self) -> int:
        return hash((self.code, self.path))

    def __repr__(self) -> str:
        return f"VersionPatchSetError(code={self.code!r}, path={self.path!r})"


def _field(obj: object, wire: str, snake: str) -> object:
    """Reads a field by its Wire_Name from a dict, or by its snake_case attribute.

    So the helper works on both a parsed model (snake_case attributes) and a plain wire-name
    mapping, without importing the models module or any collections type.
    """
    if isinstance(obj, dict):
        return obj[wire]
    return getattr(obj, snake)


def check_version_matches_patch_set(
    version: object, patch_set: object
) -> list[VersionPatchSetError]:
    """Checks that a ``ScenarioVersion`` and its ``PatchSet`` agree (4.9, 4.10).

    The Python twin of the TS ``checkVersionMatchesPatchSet``. The network revision is
    checked first: when the version's ``networkRevisionId`` differs from the patch set's
    ``baseNetworkRevisionId``, the result is ``NETWORK_REVISION_MISMATCH`` at
    ``/networkRevisionId`` and nothing else. Otherwise, when ``operationCount`` differs from
    the number of operations in the patch set, the result is ``PATCH_SET_MISMATCH`` at
    ``/operationCount``. An empty list means they agree.

    ``version`` and ``patch_set`` may be parsed models or wire-name mappings. Pure: no I/O,
    no clock, no environment.
    """
    network_revision_id = _field(version, "networkRevisionId", "network_revision_id")
    base_network_revision_id = _field(
        patch_set, "baseNetworkRevisionId", "base_network_revision_id"
    )
    if network_revision_id != base_network_revision_id:
        return [VersionPatchSetError("NETWORK_REVISION_MISMATCH", "/networkRevisionId")]

    operation_count = _field(version, "operationCount", "operation_count")
    operations = _field(patch_set, "operations", "operations")
    if operation_count != len(operations):  # type: ignore[arg-type]
        return [VersionPatchSetError("PATCH_SET_MISMATCH", "/operationCount")]
    return []
