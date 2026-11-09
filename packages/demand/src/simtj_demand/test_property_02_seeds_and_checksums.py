"""Property 2 with the real od2trips and duarouter through ``run_build``.

In-memory ``Store`` and ``Blobs`` are FAKES (documented semantics, not AWS behavior); the SUMO
tools and the Zona Río fixture network are real. Volumes are synthetic assumptions.
"""

import json
import os
import tempfile
from dataclasses import replace
from pathlib import Path
from typing import Any

import pytest
from hypothesis import assume, given
from hypothesis import strategies as st

from simtj_demand.aws_store import project_pk
from simtj_demand.conftest import FixtureNetwork
from simtj_demand.manifest import sha256_checksum
from simtj_demand.orchestrator import run_build
from simtj_demand.sumo_tools import SubprocessToolRunner, sumo_version
from simtj_demand.testing.harness import RealMonotonicClock
from simtj_demand.testing.strategies import sumo_demand_cases
from simtj_demand.testing.world import PROJECT_ID, add_build, case_world

pytestmark = pytest.mark.sumo


def test_property_2_each_manifest_records_its_own_seed_and_checksums_match_the_bytes(
    fixture_network: FixtureNetwork,
) -> None:
    """Feature: synthetic-demand, Property 2: Each manifest records its own seed, and every
    checksum matches the uploaded bytes.

    Validates: Requirements 2.8, 3.4, 4.5, 7.1, 7.2
    """
    net_xml = fixture_network.net_path.read_bytes()
    version = sumo_version(dict(os.environ))

    @given(
        sumo_demand_cases(fixture_network.internal_edges, fixture_network.boundary_edges),
        st.integers(0, 2_147_483_647),
    )
    def check(case: Any, second_seed: int) -> None:
        request = case.request
        assume(second_seed != request.seed)
        with tempfile.TemporaryDirectory(prefix="simtj-demand-p2-") as tmp:
            world, wire = case_world(
                Path(tmp) / "a", request, case.index, runner=SubprocessToolRunner(), net_xml=net_xml
            )
            world.deps_overrides["sumo_version"] = lambda: version
            world.deps_overrides["clock"] = RealMonotonicClock()
            # Property 2 is about seeds, checksums and labels, not the R-G threshold (Property 10
            # covers that). With the 0.02 default most generated cases end FAILED and were
            # discarded, which tripped Hypothesis's filter_too_much health check on a clean clone
            # (G2, 9 kept / 50 filtered). Allowing any fraction lets those cases reach the
            # assertions instead; only DEMAND_EMPTY and the trip-ID cap are still discarded.
            world.limits = replace(world.limits, max_unroutable_fraction=1.0)
            second = add_build(world, "dbuild-0002", {**wire, "seed": second_seed})
            outcomes = []
            for job, seed in ((world.job, request.seed), (second, second_seed)):
                world.workdir = Path(tmp) / f"work-{job.demand_build_id}"
                result = run_build(job, world.deps)
                # DEMAND_EMPTY or more unroutable IDs than the manifest can list is a valid
                # FAILED outcome with no manifest to check.
                assume(result.status == "READY")
                outcomes.append((seed, result))

            fingerprints = []
            for seed, result in outcomes:
                pointer = world.store.get_item(
                    project_pk(PROJECT_ID), f"DEMAND#{result.demand_revision_id}"
                )
                assert pointer is not None and pointer["status"] == "READY"
                fingerprints.append(pointer["inputFingerprint"])
                manifest = json.loads(world.blobs.objects[pointer["manifestS3Key"]])
                assert manifest["seed"] == seed
                for artifact in manifest["artifacts"]:
                    data = world.blobs.objects[artifact["s3Key"]]
                    assert artifact["checksum"] == sha256_checksum(data)
                    assert artifact["bytes"] == len(data)
                assert manifest["tripCount"] == manifest["routability"]["routedTrips"]
                assert manifest["synthetic"] is True
                assert manifest["dataLabel"] == "SYNTHETIC_DEMAND"
            assert fingerprints[0] != fingerprints[1]

    check()
