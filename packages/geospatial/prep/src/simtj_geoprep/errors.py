"""Errors of the Network_Preparer, mirroring ``GeoValidationError`` of ``@simtj/geospatial``."""

from __future__ import annotations


class PrepFailure(Exception):
    """A Network_Preparer step failed with a stable ``code`` (for example ``NETCONVERT_FAILED``).

    The message is safe to store; tool output such as stderr goes to the log only.
    """

    def __init__(
        self, code: str, message: str, reasons: tuple[dict[str, object], ...] = ()
    ) -> None:
        super().__init__(message)
        self.code = code
        # ``StudyArea.failure.reasons`` entries: ``{reason, ids, count}`` (default: none).
        self.reasons = reasons


class GeoValidationError(ValueError):
    """A geospatial input failed validation. ``code`` is stable; ``path`` names the field."""

    code = "VALIDATION_ERROR"

    def __init__(self, message: str, path: str = "") -> None:
        super().__init__(message)
        self.path = path
