"""Shared base class for every generated and public contract model."""

from pydantic import BaseModel, ConfigDict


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
