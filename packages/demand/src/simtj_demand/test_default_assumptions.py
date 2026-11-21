"""Default_Assumptions table (task 17.2; requirements 16.2 and R-08). Values are hypotheses."""

from __future__ import annotations

import dataclasses

import pytest
from simtj_contracts import (
    DEFAULT_DEMAND_ASSUMPTIONS_VERSION,
    DEFAULT_DEMAND_ASSUMPTIONS_VERSION_NEXT,
    DEFAULT_DEMAND_SEED,
)

from simtj_demand.default_assumptions import (
    ASSUMPTIONS_1_0_0,
    ASSUMPTIONS_1_1_0,
    CLASSES_1_1_0,
    DEFAULT_ASSUMPTIONS,
    DEFAULT_VEHICLE_CLASSES,
    VERSION_1_0_0,
    VERSION_1_1_0,
    assumptions_for,
    assumptions_hash,
    current_assumptions,
)
from simtj_demand.errors import BuilderError

# R-08: the canonical hash of each row, pinned per version. Editing any value without adding a new
# version (and a new line here) fails ``test_every_row_hash_is_pinned_to_its_version``.
PINNED_HASHES = {
    "default-demand-1.0.0": (
        "sha256:3a5477fb0234a29daf72b0f73ed9a51c6b6a772fc308c83a1d95dc9e4aa847a0"
    ),
    "default-demand-1.1.0": (
        "sha256:e0b29f996402a13daec11bac18378fb65f21f6b63cfa2e0342b1116cd2ea4441"
    ),
}


def test_the_table_is_keyed_by_version_and_holds_both_published_versions() -> None:
    assert set(DEFAULT_ASSUMPTIONS) == {VERSION_1_0_0, VERSION_1_1_0}
    for version, row in DEFAULT_ASSUMPTIONS.items():
        assert row.assumptions_version == version
        assert assumptions_for(version) is row


def test_the_literal_versions_equal_the_contract_constants() -> None:
    assert VERSION_1_1_0 == DEFAULT_DEMAND_ASSUMPTIONS_VERSION_NEXT
    # The current default is the published 1.1.0 row; 1.0.0 stays published for old builds.
    assert DEFAULT_DEMAND_ASSUMPTIONS_VERSION == VERSION_1_1_0
    assert VERSION_1_0_0 in DEFAULT_ASSUMPTIONS
    assert current_assumptions().assumptions_version == DEFAULT_DEMAND_ASSUMPTIONS_VERSION


def test_an_unpublished_version_is_refused() -> None:
    with pytest.raises(BuilderError) as caught:
        assumptions_for("default-demand-9.9.9")
    assert caught.value.code == "INTERNAL_ERROR"


def test_every_row_uses_the_default_seed() -> None:
    assert {row.seed for row in DEFAULT_ASSUMPTIONS.values()} == {DEFAULT_DEMAND_SEED} == {42}


def test_every_row_hash_is_pinned_to_its_version() -> None:
    assert set(PINNED_HASHES) == set(DEFAULT_ASSUMPTIONS), "add the hash of the new version"
    for version, row in DEFAULT_ASSUMPTIONS.items():
        assert assumptions_hash(row) == PINNED_HASHES[version], (
            f"{version} changed without a new assumptionsVersion (R-08)"
        )


def test_an_edited_table_changes_the_hash() -> None:
    edited = dataclasses.replace(ASSUMPTIONS_1_0_0, gateway_edge_cap=1201)
    assert assumptions_hash(edited) != assumptions_hash(ASSUMPTIONS_1_0_0)


def test_1_0_0_holds_the_approved_values() -> None:
    table = ASSUMPTIONS_1_0_0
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


def test_1_1_0_differs_from_1_0_0_only_in_version_and_class_split() -> None:
    new, old = ASSUMPTIONS_1_1_0.as_document(), ASSUMPTIONS_1_0_0.as_document()
    differing = {key for key in new if new[key] != old[key]}
    assert differing == {"assumptionsVersion", "vehicleClassSplit"}
    assert new["vehicleClassSplit"] == {"passenger": 0.87, "motorcycle": 0.05, "truck": 0.08}
    assert ASSUMPTIONS_1_1_0.split_permille() == (870, 50, 80)
    assert ASSUMPTIONS_1_0_0.split_permille() == (920, 80)


def test_class_sets_per_version() -> None:
    assert ASSUMPTIONS_1_0_0.vehicle_classes == DEFAULT_VEHICLE_CLASSES
    assert ASSUMPTIONS_1_1_0.vehicle_classes == CLASSES_1_1_0
    for row in DEFAULT_ASSUMPTIONS.values():
        assert sum(row.vehicle_class_split.values()) == pytest.approx(1.0)
        assert "bus" not in row.vehicle_class_split  # buses come from transit lines (D-14)
