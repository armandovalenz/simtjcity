"""Validation adapter (design "Validation adapter").

Task 2.4 adds only ``ContractValidationError`` and the issue shape it carries; ``load_json``,
``parse_contract``, ``to_wire`` and the issue normalization land with task 3.3. This is the
one module of ``simtj_contracts`` allowed to call ``json.loads`` (data-contracts R-11).
"""

from dataclasses import dataclass


@dataclass(frozen=True, slots=True)
class FieldIssue:
    """One ``fieldErrors[]`` entry: an RFC 6901 JSON Pointer, a field code and a message."""

    path: str
    code: str
    message: str


@dataclass(frozen=True, slots=True)
class ContractIssues:
    """Mirror of TS ``ContractIssues``: a top-level code and field issues sorted by path, code."""

    code: str
    field_errors: tuple[FieldIssue, ...]


class ContractValidationError(ValueError):
    """Raised by helpers that validate their argument; carries ``issues`` (design table).

    The message never includes the rejected value.
    """

    issues: ContractIssues

    def __init__(self, issues: ContractIssues, message: str = "contract validation failed"):
        super().__init__(message)
        self.issues = issues
