"""Property 38: Routability counts cannot drop a trip (Python).

The Python twin of the TypeScript Property 37 test
(``src/demand/routability.property.test.ts``), for ``parse_contract`` and RF-25.

*For any* valid ``DemandRevisionManifest`` whose routability counts balance —
``requestedTrips = routedTrips + unroutableTrips`` in the totals and in every
``byVehicleClass`` entry, totals equal to the sum of the per-class entries, and
``tripCount`` equal to the total ``routedTrips`` — ``parse_contract`` accepts it; the
same manifest with exactly one injected change that breaks Requirement 24 criterion 36
(a routability count or ``tripCount`` raised by +1) is rejected with top-level code
``VALIDATION_ERROR`` and an ``INVARIANT_VIOLATED`` field error at the exact path RF-25
reports.

Why a local balanced-manifest strategy rather than a shared one: this file owns only
this test, and the balanced manifest is the accepted side of the property, so it is
built from drawn per-class counts rather than hand-picked. Each per-class block draws
``routedTrips`` and ``unroutableTrips`` and derives ``requestedTrips`` as their sum; the
totals are the per-class sums and ``tripCount`` is the total ``routedTrips``, so the
strategy never emits a document RF-25 rejects. ``odTotalsByVehicleClass`` carries each
class's ``requestedTrips`` (a non-negative integer) and ``assumptions.zoneSetRevisionId``
matches the top-level one, so nothing else in the document can fail first.

The four RF-25 balance sites of criterion 36, and the path each reports
(``refinements.check_demand_revision_manifest``):

1. a total that does not balance           -> ``/routability/requestedTrips``
2. a per-class block that does not balance  -> ``.../byVehicleClass/<class>/requestedTrips``
3. a total that is not the per-class sum    -> ``/routability/<requested|routed|unroutable>Trips``
4. ``tripCount`` != total ``routedTrips``   -> ``/tripCount``

The "dropped trip" injection raises the top-level ``requestedTrips`` above
``routedTrips + unroutableTrips`` so a requested trip is neither routed nor marked
unroutable — a dropped trip — and ``/routability/requestedTrips`` fires. Every injection
only ever *raises* a non-negative integer count, so no 0-floor is tripped and the only
possible field errors are the ``INVARIANT_VIOLATED`` balance issues of RF-25. Because the
totals and ``tripCount`` interlock, one injection may legitimately make more than one
balance site fire; the test asserts that the injected site's path is present with
``INVARIANT_VIOLATED`` and that every reported field error is ``INVARIANT_VIOLATED`` —
never a type or bound issue.

Hypothesis draws the per-class counts and the injection; nothing is stochastic beyond the
generators, so no seed or ``@settings`` is pinned.

Validates: Requirements 24.57
"""

from __future__ import annotations

import copy
from typing import Any

from hypothesis import given
from hypothesis import strategies as st

from simtj_contracts._generated.constants import VEHICLE_CLASSES
from simtj_contracts.validation import parse_contract

type Doc = dict[str, Any]

#: Exactly one artifact per demand role, in RF-25 order (mirrors the TS twin).
_DEMAND_ARTIFACT_ROLES = ("odInputs", "vtypes", "trips", "routes")

#: The three count fields of a routability block.
_COUNT_FIELDS = ("requestedTrips", "routedTrips", "unroutableTrips")


def _artifacts() -> list[Doc]:
    """One artifact per demand role, with distinct S3 keys and checksums (RF-25, RF-28)."""
    return [
        {
            "role": role,
            "s3Key": f"projects/prj-r/demand/demand-r/{role}.bin",
            "checksum": f"sha256:{'0' * 63}{index % 10}",
            "bytes": index,
        }
        for index, role in enumerate(_DEMAND_ARTIFACT_ROLES)
    ]


@st.composite
def _balanced_manifest(draw: st.DrawFn) -> Doc:
    """A fully balanced ``DemandRevisionManifest`` RF-25 accepts.

    Each per-class block draws ``routedTrips`` and ``unroutableTrips`` and sets
    ``requestedTrips`` to their sum. The totals are the per-class sums and ``tripCount``
    is the total ``routedTrips``, so the manifest balances at every RF-25 site.
    """
    by_vehicle_class: Doc = {}
    for vehicle_class in VEHICLE_CLASSES:
        routed = draw(st.integers(min_value=0, max_value=5_000))
        unroutable = draw(st.integers(min_value=0, max_value=5_000))
        by_vehicle_class[vehicle_class] = {
            "requestedTrips": routed + unroutable,
            "routedTrips": routed,
            "unroutableTrips": unroutable,
        }

    def total(field: str) -> int:
        return sum(by_vehicle_class[vc][field] for vc in VEHICLE_CLASSES)

    requested = total("requestedTrips")
    routed = total("routedTrips")
    unroutable = total("unroutableTrips")

    od_totals = {vc: by_vehicle_class[vc]["requestedTrips"] for vc in VEHICLE_CLASSES}

    return {
        "schemaVersion": "1.0.0",
        "demandRevisionId": "demand-r1",
        "networkRevisionId": "net-r1",
        "zoneSetRevisionId": "zones-r1",
        "generator": {"name": "synthetic-demand", "version": "1.0.0"},
        "seed": 7,
        "timeWindow": {"startSeconds": 0, "endSeconds": 3_600},
        "tripCount": routed,
        "assumptions": {
            "method": "ZONES_OD2TRIPS_DUAROUTER",
            "zoneSetRevisionId": "zones-r1",
            "odTotalsByVehicleClass": od_totals,
            "vTypeDefaultsVersion": "1.0.0",
            "timeProfile": {
                "timeWindow": {"startSeconds": 0, "endSeconds": 3_600},
                "sliceSeconds": 3_600,
                "sliceShares": [1],
            },
            "sumoVersion": "1.20.0",
        },
        "routability": {
            "requestedTrips": requested,
            "routedTrips": routed,
            "unroutableTrips": unroutable,
            "byVehicleClass": by_vehicle_class,
            "unroutableTripIds": [],
        },
        "dataLabel": "SYNTHETIC_DEMAND",
        "provenance": {
            "correlationId": "00000000-0000-4000-8000-000000000000",
            "inputFingerprint": f"sha256:{'a' * 64}",
        },
        "synthetic": True,
        "artifacts": _artifacts(),
        "createdAt": "2026-01-01T00:00:00.000Z",
    }


@st.composite
def _injection(draw: st.DrawFn) -> tuple[str, dict[str, str]]:
    """One imbalance injection and the arguments that identify its RF-25 path.

    Returns ``(kind, params)``; each injection raises a count by +1, breaking criterion 36
    while tripping no 0-floor. ``params`` carries the ``vehicleClass`` or ``field`` the
    chosen kind needs.
    """
    kind = draw(
        st.sampled_from(("drop-trip", "per-class-balance", "total-not-sum", "trip-count"))
    )
    if kind == "per-class-balance":
        return kind, {"vehicleClass": draw(st.sampled_from(VEHICLE_CLASSES))}
    if kind == "total-not-sum":
        return kind, {"field": draw(st.sampled_from(_COUNT_FIELDS))}
    return kind, {}


def _inject(manifest: Doc, kind: str, params: dict[str, str]) -> tuple[Doc, str]:
    """Apply one injection to a balanced manifest, returning the copy and the RF-25 path.

    Every mutation only raises a count, so no non-negative floor is ever tripped.
    """
    mutated = copy.deepcopy(manifest)
    routability = mutated["routability"]

    if kind == "drop-trip":
        # Raise the total requested above routed + unroutable: one requested trip is now
        # neither routed nor unroutable — dropped — and the top-level balance fails.
        routability["requestedTrips"] += 1
        return mutated, "/routability/requestedTrips"
    if kind == "per-class-balance":
        vehicle_class = params["vehicleClass"]
        routability["byVehicleClass"][vehicle_class]["requestedTrips"] += 1
        return mutated, f"/routability/byVehicleClass/{vehicle_class}/requestedTrips"
    if kind == "total-not-sum":
        field = params["field"]
        # Raise one total above its per-class sum; RF-25 reports this field. The raise may
        # also disturb the top-level balance or tripCount, which is accepted (every
        # co-firing issue is INVARIANT_VIOLATED and the target path is asserted present).
        routability[field] += 1
        return mutated, f"/routability/{field}"
    # trip-count: raise only tripCount so it diverges from the total routedTrips.
    mutated["tripCount"] += 1
    return mutated, "/tripCount"


@given(manifest=_balanced_manifest(), injection=_injection())
def test_routability_counts_cannot_drop_a_trip(
    manifest: Doc, injection: tuple[str, dict[str, str]]
) -> None:
    """Feature: data-contracts, Property 38: Routability counts cannot drop a trip (Python).

    Validates: Requirements 24.57
    """  # noqa: E501 (the first docstring line is the fixed property tag)
    # Accepted side: a fully balanced manifest passes RF-25.
    control = parse_contract("DemandRevisionManifest", manifest)
    assert control.ok is True, (
        None if control.issues is None else control.issues.code
    )

    # Rejected side: one injected imbalance breaks criterion 36.
    kind, params = injection
    mutated, expected_path = _inject(manifest, kind, params)
    result = parse_contract("DemandRevisionManifest", mutated)
    assert result.ok is False
    assert result.issues is not None

    # RF-25 reports a schema-level validation failure.
    assert result.issues.code == "VALIDATION_ERROR"

    # The injected site is reported with INVARIANT_VIOLATED, and every field error RF-25
    # raises on this otherwise well-formed manifest is an INVARIANT_VIOLATED balance issue
    # (never a type or bound issue).
    at_path = [fe for fe in result.issues.field_errors if fe.path == expected_path]
    assert at_path, (expected_path, [(fe.path, fe.code) for fe in result.issues.field_errors])
    for error in at_path:
        assert error.code == "INVARIANT_VIOLATED"
    for error in result.issues.field_errors:
        assert error.code == "INVARIANT_VIOLATED"
