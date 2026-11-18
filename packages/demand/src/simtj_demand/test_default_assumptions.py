"""Default_Assumptions table (task 17.2; requirements 16.2 and R-08). Values are hypotheses."""

from __future__ import annotations

import dataclasses

import pytest
from simtj_contracts import DEFAULT_DEMAND_ASSUMPTIONS_VERSION, DEFAULT_DEMAND_SEED

from simtj_demand.default_assumptions import (
    DEFAULT_ASSUMPTIONS,
    DEFAULT_VEHICLE_CLASSES,
    assumptions_hash,
)

# R-08: the canonical hash of the table, pinned per version. Editing any value without adding a new
# version (and a new line here) fails ``test_table_hash_is_pinned_to_its_version``.
PINNED_HASHES = {
    "default-demand-1.0.0": (
        "sha256:3a5477fb0234a29daf72b0f73ed9a51c6b6a772fc308c83a1d95dc9e4aa847a0"
    ),
}


def test_version_equals_the_contract_constant() -> None:
    assert DEFAULT_ASSUMPTIONS.assumptions_version == DEFAULT_DEMAND_ASSUMPTIONS_VERSION
    assert DEFAULT_ASSUMPTIONS.seed == DEFAULT_DEMAND_SEED == 42


def test_table_hash_is_pinned_to_its_version() -> None:
    version = DEFAULT_ASSUMPTIONS.assumptions_version
    assert version in PINNED_HASHES, f"add the hash of {version} to PINNED_HASHES"
    assert assumptions_hash() == PINNED_HASHES[version], (
        "DEFAULT_ASSUMPTIONS changed without a new assumptionsVersion (R-08)"
    )


def test_an_edited_table_changes_the_hash() -> None:
    edited = dataclasses.replace(DEFAULT_ASSUMPTIONS, gateway_edge_cap=1201)
    assert assumptions_hash(edited) != assumptions_hash()


def test_table_holds_the_approved_values() -> None:
    table = DEFAULT_ASSUMPTIONS
    assert dict(table.rate_per_lane) == {
        "primary": 400,
        "secondary": 300,
        "tertiary": 200,
        "other": 100,
    }
    assert table.gateway_edge_cap == 1200
    assert dict(table.vehicle_class_split) == {"passenger": 0.92, "truck": 0.08}
    assert table.through_traffic_share == 0.30
    assert table.intrazonal_share == 0.15
    assert table.trip_budget == 10_000  # half of maxDemandTrips (20000)
    window = table.time_profile["timeWindow"]
    assert (window["startSeconds"], window["endSeconds"]) == (25200, 28800)
    assert table.time_profile["sliceSeconds"] == 900
    assert tuple(table.time_profile["sliceShares"]) == (0.20, 0.30, 0.30, 0.20)


def test_only_passenger_and_truck_classes() -> None:
    assert set(DEFAULT_ASSUMPTIONS.vehicle_class_split) == set(DEFAULT_VEHICLE_CLASSES)
    assert sum(DEFAULT_ASSUMPTIONS.vehicle_class_split.values()) == pytest.approx(1.0)
