"""Contract_Constants are public on ``simtj_contracts`` (DC-38), not only in ``_generated``."""

import re

import simtj_contracts
from simtj_contracts._generated import constants as generated

# What `services/agents/planning` `contract_refs.py` reached below the namespace for.
REQUIRED = (
    "CURRENT_SCHEMA_VERSION",
    "D02_METRICS",
    "ID_PATTERNS",
    "PERMISSIONS",
    "PERMISSION_MATRIX",
    "PLANNING_FAILURE_CATEGORIES",
    "PLANNING_GOALS",
    "PLANNING_LOCALES",
    "ROLES",
)


def test_required_constants_are_public_and_identical() -> None:
    for name in REQUIRED:
        assert name in simtj_contracts.__all__, name
        assert getattr(simtj_contracts, name) is getattr(generated, name), name


def test_every_bound_constant_is_public() -> None:
    bounds = [n for n in dir(generated) if re.fullmatch(r"(MAX|MIN)_[A-Z0-9_]+", n)]
    assert bounds
    for name in bounds:
        assert name in simtj_contracts.__all__, name
        assert getattr(simtj_contracts, name) == getattr(generated, name), name
