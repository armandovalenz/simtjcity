"""Planning_API admission, validation part (design "Planning_API", POST step 4).

The admission transaction (steps 5 to 9) is added in task 8.4. This module is pure.
"""

from simtj_contracts import (
    ContractIssues,
    CreatePlanningRequest,
    load_json,
    parse_contract,
)
from simtj_contracts.validation import ContractValidationError

from simtj_planning_agent.contract_refs import MAX_REQUEST_BODY_BYTES


def validate_create_request(raw_body: bytes | str) -> CreatePlanningRequest | ContractIssues:
    """Validate a ``POST`` body against ``CreatePlanningRequest`` (1.1, 1.2, 1.3, 14.1).

    The size is checked before parsing (413 ``PAYLOAD_TOO_LARGE``). A body that is not JSON,
    an unknown field, a bad ``goal``, ``note`` or ``locale`` and a missing ``scenarioId``
    give ``VALIDATION_ERROR`` with RFC 6901 paths in ``fieldErrors``. The caller turns the
    issues into an envelope with ``to_error_envelope``.
    """
    size = len(raw_body) if isinstance(raw_body, bytes) else len(raw_body.encode("utf-8"))
    if size > MAX_REQUEST_BODY_BYTES:
        return ContractIssues(code="PAYLOAD_TOO_LARGE", field_errors=())
    try:
        document = load_json(raw_body)
    except ContractValidationError as error:
        return error.issues
    result = parse_contract("CreatePlanningRequest", document)
    if result.ok:
        assert isinstance(result.value, CreatePlanningRequest)
        return result.value
    assert result.issues is not None
    return result.issues
