"""Shared base class for every generated and public contract model."""

from collections.abc import Mapping
from types import UnionType
from typing import Annotated, Any, Self, TypeAliasType, Union, get_args, get_origin

from pydantic import BaseModel, ConfigDict, ValidationError, model_validator
from pydantic.config import ExtraValues
from pydantic_core import InitErrorDetails

from simtj_contracts.validation import ContractValidationError, load_json


def _unwrap(annotation: Any) -> Any:
    """Strips ``type`` aliases and ``Annotated`` until a plain type remains."""
    while True:
        if isinstance(annotation, TypeAliasType):
            annotation = annotation.__value__
        elif get_origin(annotation) is Annotated:
            annotation = get_args(annotation)[0]
        else:
            return annotation


def _has_tuple(annotation: Any, seen: frozenset[int] = frozenset()) -> bool:
    """True when a ``tuple`` appears in ``annotation`` outside a nested model."""
    if id(annotation) in seen:
        return False
    seen = seen | {id(annotation)}
    annotation = _unwrap(annotation)
    origin = get_origin(annotation)
    if origin is tuple:
        return True
    if origin in (list, Union, UnionType):
        return any(_has_tuple(arg, seen) for arg in get_args(annotation))
    return False


def _lists_to_tuples(annotation: Any, value: Any) -> Any:
    """Turns each JSON array that ``annotation`` types as a ``tuple`` into a ``tuple``.

    Only the container changes; items are converted recursively and validated afterwards
    in strict mode as usual. A value whose shape does not match is returned unchanged, so
    Pydantic reports the usual error.
    """
    annotation = _unwrap(annotation)
    origin = get_origin(annotation)
    if origin is tuple and isinstance(value, list):
        args = get_args(annotation)
        if len(args) == 2 and args[1] is Ellipsis:
            return tuple(_lists_to_tuples(args[0], item) for item in value)
        if len(args) == len(value):
            return tuple(_lists_to_tuples(arg, item) for arg, item in zip(args, value, strict=True))
        return tuple(value)
    if origin is list and isinstance(value, list):
        (item_type,) = get_args(annotation)
        return [_lists_to_tuples(item_type, item) for item in value]
    if origin in (Union, UnionType):
        for arm in get_args(annotation):
            converted = _lists_to_tuples(arm, value)
            if converted is not value:
                return converted
    return value


class ContractModel(BaseModel):
    """Base of every Contract model (design "ContractModel base").

    - ``extra="forbid"``: undeclared properties are rejected (16.4).
    - ``populate_by_name`` / ``validate_by_alias`` / ``serialize_by_alias``: Python code uses
      snake_case attributes, the wire keeps camelCase Wire_Names.
    - ``strict=True``: ``"35"`` and ``true`` are not coerced into integers, as in Zod.
    - ``allow_inf_nan=False``: only finite numbers, as in JSON.
    - ``regex_engine="rust-regex"``: patterns follow the portable regex rule.
    - ``frozen=True``: validated contract values are immutable.

    JSON arrays as tuples (DC-22): the generator types a closed positional array (JSON
    Schema ``prefixItems``, Zod ``z.tuple``, for example a ``Position``) as ``tuple[...]``,
    and strict mode accepts only a Python ``tuple`` for it, rejecting the ``list`` that JSON
    parsing produces (``tuple_type``). The ``_json_arrays_as_tuples`` ``mode="before"``
    validator converts those lists, and only those: fields typed ``list`` stay lists, and
    nested models run their own validator. Only the container changes; the items are still
    validated strictly. A list of the wrong length or shape is passed through unchanged
    (as a tuple of the same items, or as is), so Pydantic reports its usual error at the
    field's path and a document is accepted exactly when Zod accepts it.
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

    @model_validator(mode="before")
    @classmethod
    def _json_arrays_as_tuples(cls, data: Any) -> Any:
        if not isinstance(data, Mapping):
            return data
        converted: dict[Any, Any] | None = None
        for name, field in cls.model_fields.items():
            if not _has_tuple(field.annotation):
                continue
            for key in {field.alias or name, name}:
                if key in data:
                    if converted is None:
                        converted = dict(data)
                    converted[key] = _lists_to_tuples(field.annotation, data[key])
        return data if converted is None else converted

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
