"""Shared base class for every generated and public contract model."""

from typing import Any, Self

from pydantic import BaseModel, ConfigDict, ValidationError
from pydantic.config import ExtraValues
from pydantic_core import InitErrorDetails

from simtj_contracts.validation import ContractValidationError, load_json


class ContractModel(BaseModel):
    """Base of every Contract model (design "ContractModel base").

    - ``extra="forbid"``: undeclared properties are rejected (16.4).
    - ``populate_by_name`` / ``validate_by_alias`` / ``serialize_by_alias``: Python code uses
      snake_case attributes, the wire keeps camelCase Wire_Names.
    - ``strict=True``: ``"35"`` and ``true`` are not coerced into integers, as in Zod.
    - ``allow_inf_nan=False``: only finite numbers, as in JSON.
    - ``regex_engine="rust-regex"``: patterns follow the portable regex rule.
    - ``frozen=True``: validated contract values are immutable.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
        strict=True,
        allow_inf_nan=False,
        validate_by_alias=True,
        serialize_by_alias=True,
        regex_engine="rust-regex",
        frozen=True,
    )

    @classmethod
    def model_validate_json(
        cls,
        json_data: str | bytes | bytearray,
        *,
        strict: bool | None = None,
        extra: ExtraValues | None = None,
        context: Any | None = None,
        by_alias: bool | None = None,
        by_name: bool | None = None,
    ) -> Self:
        """Parses with ``load_json`` (JS number semantics), then validates (R-11).

        Pydantic's native JSON parser would keep ``35.0`` a float; ``load_json`` makes it
        ``35`` as ``JSON.parse`` does, so both languages accept the same documents. Text
        that is not JSON raises ``ValidationError`` of type ``json_invalid`` at the root,
        without the input.
        """
        try:
            data = load_json(json_data)
        except ContractValidationError:
            raise ValidationError.from_exception_data(
                cls.__name__,
                [
                    InitErrorDetails(
                        type="json_invalid", loc=(), input="", ctx={"error": "invalid JSON"}
                    )
                ],
            ) from None
        return cls.model_validate(
            data, strict=strict, extra=extra, context=context, by_alias=by_alias, by_name=by_name
        )
