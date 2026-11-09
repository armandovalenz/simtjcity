"""Limits_Parameters of the Demand_Builder (task 12.3, requirements 4.3, 5.1, 5.2, 5.4, A-03).

``load_limits`` reads the four numeric parameters from SSM Parameter Store with
``ssm:GetParameter`` (no cache: a task is short-lived). A missing or non-numeric value is
``INTERNAL_ERROR``: a mis-provisioned stack is not a user error. ``local_limits`` holds the A-03
proposals, which are hypotheses until measured on Zona Río; they are used only by the local CLI.
"""

from __future__ import annotations

import math
import os
from typing import Any, Final

from botocore.exceptions import ClientError

from simtj_demand.errors import BuilderError
from simtj_demand.semantics import DemandLimits

PARAMETER_NAMES: Final = (
    "maxDemandTrips",
    "maxDemandWindowSeconds",
    "maxDemandBuildSeconds",
    "maxUnroutableFraction",
)


def local_limits() -> DemandLimits:
    """The A-03 defaults, for local mode only."""
    return DemandLimits(
        max_demand_trips=20_000,
        max_demand_window_seconds=7_200,
        max_demand_build_seconds=600,
        max_unroutable_fraction=0.02,
    )


def _integer(raw: str) -> int:
    value = float(raw)
    if not math.isfinite(value) or value != int(value) or value <= 0:
        raise ValueError(raw)
    return int(value)


def _fraction(raw: str) -> float:
    value = float(raw)
    if not math.isfinite(value) or not 0 <= value <= 1:
        raise ValueError(raw)
    return value


def parameter_name(prefix: str, name: str) -> str:
    return f"{prefix.rstrip('/')}/{name}"


def load_limits(prefix: str, client: Any = None) -> DemandLimits:
    """Read the four parameters under ``prefix``; any failure to read or parse is INTERNAL_ERROR."""
    if not prefix:
        raise BuilderError("INTERNAL_ERROR")
    if client is None:
        import boto3  # noqa: PLC0415 - imported lazily so unit tests need no AWS setup

        client = boto3.client("ssm", region_name=os.environ.get("AWS_REGION"))
    raw: dict[str, str] = {}
    for name in PARAMETER_NAMES:
        try:
            response = client.get_parameter(Name=parameter_name(prefix, name))
            raw[name] = str(response["Parameter"]["Value"])
        except (ClientError, KeyError, TypeError):
            raise BuilderError("INTERNAL_ERROR") from None
    try:
        return DemandLimits(
            max_demand_trips=_integer(raw["maxDemandTrips"]),
            max_demand_window_seconds=_integer(raw["maxDemandWindowSeconds"]),
            max_demand_build_seconds=_integer(raw["maxDemandBuildSeconds"]),
            max_unroutable_fraction=_fraction(raw["maxUnroutableFraction"]),
        )
    except ValueError:
        raise BuilderError("INTERNAL_ERROR") from None
