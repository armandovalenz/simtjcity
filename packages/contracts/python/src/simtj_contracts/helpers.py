"""Pure contract helpers (design DC-17).

``utc_timestamp_to_epoch_millis`` mirrors TS ``utcTimestampToEpochMillis``
(``src/primitives/time.ts``): integer days-from-civil arithmetic over the fields the
``UtcTimestamp`` pattern captures. No ``datetime``, clock or environment module is used, so
both languages return the same number for every accepted string, including dates the
pattern allows but the calendar does not (R-07).
"""

import re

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
