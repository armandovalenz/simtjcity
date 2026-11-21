"""Input_Fingerprint and the stored ``od-inputs.json`` (design "Input_Fingerprint and odInputs").

Pure module. The applied Time_Profile (default included) is part of the fingerprint, so a request
that omits the profile and one that spells out the default get the same fingerprint (11.11).
``projectId`` and ``correlationId`` are excluded; reuse is scoped to the project by the claim item.
"""

from __future__ import annotations

import hashlib
from collections.abc import Mapping
from typing import Any

from simtj_contracts import DemandRequest
from simtj_contracts.canonical_json import canonical_json
from simtj_contracts.validation import to_wire

from simtj_demand import GENERATOR_NAME
from simtj_demand.request import apply_default_time_profile


def _sorted_body(req: DemandRequest) -> dict[str, Any]:
    """Traffic inputs, OD cells and the applied Time_Profile in wire form, sorted (2.5)."""
    wire = to_wire(apply_default_time_profile(req))
    return {
        "trafficInputs": sorted(wire["trafficInputs"], key=lambda t: t["edgeId"]),
        "odMatrix": sorted(
            wire["odMatrix"],
            key=lambda c: (c["originZoneId"], c["destinationZoneId"], c["vehicleClass"]),
        ),
        "timeProfile": wire["timeProfile"],
    }


def fingerprint_inputs(
    req: DemandRequest,
    *,
    generator_version: str,
    sumo_version: str,
    vtype_defaults_version: str,
    origin: str = "USER",
    assumptions_version: str | None = None,
) -> dict[str, Any]:
    """Every input that decides the output bytes, in a form that ignores request ordering.

    ``origin`` and ``assumptions_version`` enter the fingerprint only for ``DEFAULT`` (16.10), so
    the fingerprint of every ``USER`` request, and every committed fixture checksum, is unchanged.
    """
    body = _sorted_body(req)
    fingerprint = {
        "networkRevisionId": req.network_revision_id,
        "zoneSetRevisionId": req.zone_set_revision_id,
        "trafficInputs": body["trafficInputs"],
        "odMatrix": body["odMatrix"],
        "timeProfile": body["timeProfile"],
        "seed": req.seed,
        "generator": {"name": GENERATOR_NAME, "version": generator_version},
        "sumoVersion": sumo_version,
        "vTypeDefaultsVersion": vtype_defaults_version,
    }
    if origin == "DEFAULT":
        fingerprint["origin"] = "DEFAULT"
        fingerprint["assumptionsVersion"] = assumptions_version
    return fingerprint


def input_fingerprint(inputs: Mapping[str, Any]) -> str:
    """``sha256:`` over the RFC 8785 serialization of ``inputs``."""
    digest = hashlib.sha256(canonical_json(dict(inputs)).encode("utf-8")).hexdigest()
    return f"sha256:{digest}"


def od_inputs_bytes(req: DemandRequest) -> bytes:
    """Stored ``od-inputs.json``: a ``DemandOdInputs`` as canonical JSON plus a newline (3.5)."""
    document = {"schemaVersion": req.schema_version, **_sorted_body(req)}
    return canonical_json(document).encode("utf-8") + b"\n"
