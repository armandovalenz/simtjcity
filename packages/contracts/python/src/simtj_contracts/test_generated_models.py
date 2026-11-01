"""Generated Pydantic model walk (Requirements 1.5, 16.4).

Walks every model class of ``_generated/models.py`` and ``models.py``, so each Contract
family is covered as soon as its models are generated. Wire_Names come from the committed
``schema/_bundle.schema.json``, read from disk.
"""

import inspect
import re
from pathlib import Path
from types import ModuleType
from typing import Any

import pytest
from pydantic import BaseModel, RootModel

from simtj_contracts import models as public_models
from simtj_contracts._generated import models as generated_models
from simtj_contracts.validation import load_json

BUNDLE = Path(__file__).resolve().parents[3] / "schema" / "_bundle.schema.json"
CAMEL_CASE = re.compile(r"^[a-z][a-zA-Z0-9]*$")
SUBSCHEMA_LIST_KEYWORDS = ("anyOf", "oneOf", "allOf", "prefixItems")
SUBSCHEMA_MAP_KEYWORDS = ("properties", "$defs", "patternProperties")
SUBSCHEMA_KEYWORDS = ("items", "additionalProperties", "propertyNames", "contains", "not")


def _model_classes(module: ModuleType) -> list[type[BaseModel]]:
    # Object models only. A ``RootModel`` (for example the ``OdMatrix`` root list) has a
    # single ``root`` field and no object property set, so the object-shape invariants below
    # (``extra="forbid"``, camelCase Wire_Names) do not apply to it.
    return [
        cls
        for _, cls in inspect.getmembers(module, inspect.isclass)
        if issubclass(cls, BaseModel)
        and not issubclass(cls, RootModel)
        and cls.__module__ == module.__name__
    ]


MODELS = sorted(
    {*_model_classes(generated_models), *_model_classes(public_models)},
    key=lambda cls: f"{cls.__module__}.{cls.__qualname__}",
)


def _to_snake(wire_name: str) -> str:
    return re.sub(r"(?<!^)(?=[A-Z])", "_", wire_name).lower()


def _object_property_sets(node: Any, out: set[frozenset[str]]) -> set[frozenset[str]]:
    """Collects the property-name set of every object subschema of the bundle."""
    if not isinstance(node, dict):
        return out
    properties = node.get("properties")
    if isinstance(properties, dict):
        out.add(frozenset(properties))
    for keyword in SUBSCHEMA_MAP_KEYWORDS:
        children = node.get(keyword)
        if isinstance(children, dict):
            for child in children.values():
                _object_property_sets(child, out)
    for keyword in SUBSCHEMA_LIST_KEYWORDS:
        children = node.get(keyword)
        if isinstance(children, list):
            for child in children:
                _object_property_sets(child, out)
    for keyword in SUBSCHEMA_KEYWORDS:
        _object_property_sets(node.get(keyword), out)
    return out


WIRE_NAME_SETS = _object_property_sets(load_json(BUNDLE.read_bytes()), set())


def _id(cls: type[BaseModel]) -> str:
    return f"{cls.__module__.rsplit('.', 2)[-2]}.{cls.__qualname__}"


def test_walks_at_least_one_generated_model() -> None:
    assert _model_classes(generated_models)


@pytest.mark.parametrize("model", MODELS, ids=_id)
def test_model_forbids_extra_and_populates_by_name(model: type[BaseModel]) -> None:
    """16.4: ``extra="forbid"`` and ``populate_by_name=True`` on every model."""
    assert model.model_config.get("extra") == "forbid"
    assert model.model_config.get("populate_by_name") is True


@pytest.mark.parametrize("model", MODELS, ids=_id)
def test_every_attribute_aliases_its_wire_name(model: type[BaseModel]) -> None:
    """1.5, 16.4: each snake_case attribute aliases its camelCase Wire_Name."""
    wire_names: set[str] = set()
    for name, field in model.model_fields.items():
        wire = field.alias if field.alias is not None else name
        assert CAMEL_CASE.fullmatch(wire), f"{name}: Wire_Name {wire!r} is not camelCase"
        assert _to_snake(wire) == name, f"{name}: does not alias Wire_Name {wire!r}"
        if "_" in name:
            assert field.alias == wire
        wire_names.add(wire)
    assert frozenset(wire_names) in WIRE_NAME_SETS, (
        f"{model.__qualname__}: Wire_Names {sorted(wire_names)} match no bundle object"
    )
