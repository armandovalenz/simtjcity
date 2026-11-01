"""Refinements (RF-nn) as pure functions (design "Refinement register").

Each function is the Python twin of one Zod ``.superRefine`` and returns the issues it
finds, in check order, with the same paths and field codes as the TS side. Paths are
relative to the model the refinement runs on; Pydantic prefixes the enclosing location
when that model is nested. The public models in ``models.py`` call these functions from
``@model_validator(mode="after")`` and raise every issue at once.

No I/O, clock or environment access. Contract families add their RF-nn functions here as
they land.
"""

from dataclasses import dataclass

from simtj_contracts._generated.constants import (
    ERROR_CODE_TABLE,
    MAX_EMAIL_LOCAL_PART_LENGTH,
)

type IssuePath = tuple[str | int, ...]


@dataclass(frozen=True, slots=True)
class RefinementIssue:
    """One refinement issue: path relative to the refined model, field code, optional top code."""

    path: IssuePath
    field_code: str
    top_code: str | None = None


def check_retryable(
    code: str, retryable: bool, path: IssuePath = ("retryable",)
) -> list[RefinementIssue]:
    """RF-15: ``retryable`` equals ``ERROR_CODE_TABLE[code].retryable`` (6.3, 24.28, 26.5).

    ``path`` is the path of the ``retryable`` field relative to the refined model, so
    ``DemandBuild.failure`` and ``ProjectDeletionRecord.failure`` reuse the check with
    ``("failure", "retryable")``. A code outside the table is left to the enum check of the
    base shape, which runs first.
    """
    row = ERROR_CODE_TABLE.get(code)
    if row is None or row["retryable"] == retryable:
        return []
    return [RefinementIssue(path=path, field_code="INVARIANT_VIOLATED")]


def check_email_local_part(email: str, path: IssuePath = ("email",)) -> list[RefinementIssue]:
    """RF-26: the email local part is at most ``MAX_EMAIL_LOCAL_PART_LENGTH`` (23.27, 23.28).

    The twin of the TS ``EmailSchema`` ``.superRefine``. The overall length and the lowercase
    shape are the base field's ``max_length`` and ``pattern``; only the local-part length is
    checked here, reported as ``TOO_LONG`` at ``/email`` (23.28). The local part is everything
    before the last ``@``; a string with no ``@`` fails the base pattern first.
    """
    at = email.rfind("@")
    local = email if at == -1 else email[:at]
    if len(local) > MAX_EMAIL_LOCAL_PART_LENGTH:
        return [RefinementIssue(path=path, field_code="TOO_LONG")]
    return []
