"""Public Contract models (design "Public Python models").

Each generated class in ``_generated/models.py`` whose Contract has refinements is
subclassed here under the same name, with one ``@model_validator(mode="after")`` that calls
the pure checks in ``refinements.py`` and hands every issue to ``raise_refinement_issues``.
Classes without refinements are re-exported unchanged. ``CONTRACT_MODELS`` maps each
registered Contract name to its public class for ``parse_contract``.

The pattern, as the first generated Contract (``ErrorEnvelope``, task 4.3) will use it::

    from simtj_contracts._generated import models as _gen

    class ErrorEnvelope(_gen.ErrorEnvelope):
        @model_validator(mode="after")
        def _refine(self) -> Self:
            raise_refinement_issues(
                type(self).__name__, refinements.check_retryable(self.code, self.retryable)
            )
            return self

``model_validate_json`` routes through ``load_json`` on every model, through the
``ContractModel`` base (R-11).
"""

from collections.abc import Mapping, Sequence
from types import MappingProxyType

from pydantic import ValidationError
from pydantic_core import InitErrorDetails, PydanticCustomError

from simtj_contracts._base import ContractModel
from simtj_contracts.refinements import RefinementIssue
from simtj_contracts.validation import REFINEMENT_ERROR_TYPE, field_error_message


def raise_refinement_issues(title: str, issues: Sequence[RefinementIssue]) -> None:
    """Raises one ``ValidationError`` holding every issue; does nothing when there are none.

    Each line error has type ``contract_refinement``, ``loc`` = the issue path, and ``ctx``
    with ``field_code`` and optional ``top_code``, which ``to_contract_issues`` reads. The
    message is the fixed template of the field code, and no input value is attached.
    """
    if not issues:
        return
    line_errors: list[InitErrorDetails] = []
    for issue in issues:
        ctx: dict[str, str] = {"field_code": issue.field_code}
        if issue.top_code is not None:
            ctx["top_code"] = issue.top_code
        line_errors.append(
            InitErrorDetails(
                type=PydanticCustomError(
                    REFINEMENT_ERROR_TYPE, field_error_message(issue.field_code), ctx
                ),
                loc=issue.path,
                input=None,
            )
        )
    raise ValidationError.from_exception_data(title, line_errors)


# Registered Contract name -> public model. Filled as contract families land (task 4.3 on).
CONTRACT_MODELS: Mapping[str, type[ContractModel]] = MappingProxyType({})
