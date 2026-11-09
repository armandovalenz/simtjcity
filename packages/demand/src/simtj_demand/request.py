"""Validation layer 1: the ``DemandRequest`` schema (design "Validation layer 1").

The contract does the field-level work (``simtj_contracts.parse_contract``); this module maps
its issues to ``BuilderIssue`` and decides the top-level code through ``top_level_code``
(requirements 11.3, 11.15, 11.16). Pure module: no I/O.
"""

from __future__ import annotations

import math
from typing import Final

from simtj_contracts import SLICE_SHARE_SUM_TOLERANCE, DemandRequest, TimeProfile
from simtj_contracts.validation import (
    ContractValidationError,
    load_json,
    parse_contract,
    to_wire,
)

from simtj_demand.errors import (
    VALIDATION_ERROR,
    BuilderError,
    BuilderIssue,
    make_issue,
    top_level_code,
)

_SHARES_PATH: Final = "/timeProfile/sliceShares"
# A-07: 07:00 to 08:00 in four 15-minute slices.
DEFAULT_TIME_PROFILE: Final[TimeProfile] = TimeProfile.model_validate(
    {
        "timeWindow": {"startSeconds": 25200, "endSeconds": 28800},
        "sliceSeconds": 900,
        "sliceShares": [0.20, 0.30, 0.30, 0.20],
    }
)


def load_request(raw: bytes) -> DemandRequest:
    """Parse and validate ``raw`` as a ``DemandRequest``.

    Raises ``BuilderError`` with ``VALIDATION_ERROR``, ``UNSUPPORTED_SCHEMA_VERSION`` or
    ``OD_BUS_NOT_ALLOWED``. Issues are never dropped to reach ``OD_BUS_NOT_ALLOWED`` (11.16).
    """
    try:
        data = load_json(raw)
        result = parse_contract("DemandRequest", data)
    except ContractValidationError as error:
        raise _to_builder_error(error.issues, None) from None
    if result.ok and isinstance(result.value, DemandRequest):
        return result.value
    if result.issues is None:
        raise BuilderError("INTERNAL_ERROR")
    raise _to_builder_error(result.issues, data)


def _duplicate_od_keys(data: object) -> list[BuilderIssue]:
    """``DUPLICATE`` issues for repeated OD_Keys among cells that are not ``bus`` cells.

    The Contract runs its uniqueness refinement only when the field-level rules pass, so a
    request that also has a field-level defect (a ``bus`` cell, a negative volume) would lose its
    ``DUPLICATE`` entries. Requirement 11.16 asks for an entry for every defect, so the builder
    adds them here. A ``bus`` cell is already rejected on its own and is not part of the scan.
    """
    cells = data.get("odMatrix") if isinstance(data, dict) else None
    if not isinstance(cells, list):
        return []
    seen: set[tuple[str, str, str]] = set()
    issues: list[BuilderIssue] = []
    for index, cell in enumerate(cells):
        if not isinstance(cell, dict):
            continue
        key = tuple(cell.get(f) for f in ("originZoneId", "destinationZoneId", "vehicleClass"))
        if not all(isinstance(part, str) for part in key) or key[2] == "bus":
            continue
        if key in seen:
            issues.append(make_issue("DUPLICATE", f"/odMatrix/{index}"))
        seen.add(key)  # type: ignore[arg-type]
    return issues


def _slice_share_defect(data: object) -> list[BuilderIssue]:
    """The requirement 11.10 issue when ``sliceShares`` holds a negative value or misses sum 1.

    Layer 2 (``semantics``) owns this check but never runs once the schema layer fails. A share
    above ``MAX_SLICE_SHARE`` (for example ``[1.1]``) fails the schema at
    ``/timeProfile/sliceShares/0`` and would hide the sum defect, which 11.10 reports at
    ``/timeProfile/sliceShares``. Counterexample of Property 3 on a clean clone (gate G2).
    Only lists of real numbers are judged; any other shape is a schema issue already.
    """
    profile = data.get("timeProfile") if isinstance(data, dict) else None
    shares = profile.get("sliceShares") if isinstance(profile, dict) else None
    if not isinstance(shares, list) or not shares:
        return []
    if not all(
        isinstance(s, int | float) and not isinstance(s, bool) and math.isfinite(s) for s in shares
    ):
        return []
    if any(s < 0 for s in shares) or abs(sum(shares) - 1.0) > SLICE_SHARE_SUM_TOLERANCE:
        return [make_issue(VALIDATION_ERROR, _SHARES_PATH)]
    return []


def _to_builder_error(issues: object, data: object) -> BuilderError:
    code = getattr(issues, "code")  # noqa: B009 - ContractIssues
    mapped = [
        BuilderIssue(code=fe.code, path=fe.path, message=fe.message)
        for fe in getattr(issues, "field_errors")  # noqa: B009
    ]
    if mapped:
        present = {(i.path, i.code) for i in mapped}
        extra = _duplicate_od_keys(data) + _slice_share_defect(data)
        mapped += [i for i in extra if (i.path, i.code) not in present]
    if not mapped:
        return BuilderError(code)
    return BuilderError(top_level_code(mapped, layer_code=code), mapped)


def apply_default_time_profile(req: DemandRequest) -> DemandRequest:
    """Requirement 11.11: an omitted Time_Profile gets ``DEFAULT_TIME_PROFILE``."""
    wire = to_wire(req)
    if "timeProfile" in wire:
        return req
    wire["timeProfile"] = to_wire(DEFAULT_TIME_PROFILE)
    return DemandRequest.model_validate(wire)
