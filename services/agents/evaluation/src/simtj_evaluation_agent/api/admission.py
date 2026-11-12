"""Request validation for ``POST …/evaluation-requests`` (task 3.1, Requirement 1).

Pure: the body size is checked before parsing (413), then the Contract is the only validator.
The admission steps that touch stores come in task 10.2.
"""

from typing import NamedTuple

from simtj_evaluation_agent.contracts import (
    MAX_REQUEST_BODY_BYTES,
    ContractIssues,
    ContractValidationError,
    CreateEvaluationRequest,
    load_json,
    parse_contract,
)


class RequestRejection(NamedTuple):
    """A rejected request: the HTTP status and the Contract issues for the Error_Envelope."""

    status: int
    issues: ContractIssues


def validate_create_request(raw: bytes) -> CreateEvaluationRequest | RequestRejection:
    if len(raw) > MAX_REQUEST_BODY_BYTES:
        return RequestRejection(413, ContractIssues(code="PAYLOAD_TOO_LARGE", field_errors=()))
    try:
        document = load_json(raw)
    except ContractValidationError as error:
        return RequestRejection(400, error.issues)
    parsed = parse_contract("CreateEvaluationRequest", document)
    if not parsed.ok:
        return RequestRejection(400, parsed.issues)  # type: ignore[arg-type]
    return parsed.value  # type: ignore[return-value]
