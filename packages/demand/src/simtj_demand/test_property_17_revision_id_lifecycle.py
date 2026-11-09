"""Property 17 with in-memory FAKES (no SUMO runs). Volumes are synthetic assumptions.

The project-deleting rejection (X-11) is not drawn: it leaves the assigned ID without a ``FAILED``
pointer by design and is covered by ``test_orchestrator.py``. The tool timeout and the tool exit
are simulated by a shim that calls the blocking or exiting FAKE runner like the real pipeline does.
"""

import json
import tempfile
from pathlib import Path
from typing import Any
from unittest.mock import patch

from hypothesis import assume, given
from hypothesis import strategies as st
from simtj_contracts.validation import to_wire

from simtj_demand import orchestrator
from simtj_demand.aws_store import project_pk
from simtj_demand.errors import BuilderError, to_error_envelope
from simtj_demand.manifest import DemandKeys
from simtj_demand.orchestrator import run_build
from simtj_demand.semantics import DemandLimits
from simtj_demand.testing.fakes import BlockingToolRunner, ExitingToolRunner, StoreError
from simtj_demand.testing.harness import PositionalIds, log_blob_puts, total_trips
from simtj_demand.testing.strategies import valid_demand_cases
from simtj_demand.testing.world import (
    DEMAND_BUILD_ID,
    NETWORK_REVISION_ID,
    PROJECT_ID,
    ZONE_SET_REVISION_ID,
    case_world,
    fake_build_artifacts,
    fake_outputs,
    reseed_request,
)

UPLOADS = ("od_inputs", "vtypes", "trips", "routes", "manifest")
BEFORE_PERSISTENCE = (
    "schema",
    "precondition",
    "semantics",
    "trip_cap",
    "tool_timeout",
    "tool_exit",
    "outcome_gate",
)
IN_PERSISTENCE = ("manifest_invalid", "upload", "transaction", "sigterm", "already_failed")

failure_points = st.one_of(
    st.just(("none",)),
    st.tuples(st.sampled_from(BEFORE_PERSISTENCE)),
    st.tuples(st.sampled_from(("manifest_invalid", "transaction", "already_failed"))),
    st.tuples(st.sampled_from(("upload", "sigterm")), st.integers(0, 4)),
)


def test_property_17_demand_revision_id_exists_exactly_when_persistence_started() -> None:
    """Feature: synthetic-demand, Property 17: A `demandRevisionId` exists exactly when
    persistence started, and then it is never left unmarked.

    Validates: Requirements 1.9, 10.5, 10.6
    """

    @given(valid_demand_cases(), failure_points)
    def check(case: Any, plan: tuple[Any, ...]) -> None:
        request, index = case
        assume(total_trips(request) > 0)
        kind = plan[0]
        with tempfile.TemporaryDirectory(prefix="simtj-demand-p17-") as tmp:
            runner = {"tool_timeout": BlockingToolRunner, "tool_exit": ExitingToolRunner}.get(kind)
            world, wire = case_world(
                Path(tmp), request, index, **({"runner": runner()} if runner else {})
            )
            events: list[str] = []
            world.ids = PositionalIds(events)
            world.ids.build_no = 1  # type: ignore[attr-defined]
            log_blob_puts(world.blobs, events)
            revision_id = "demand-pbt1"
            keys = DemandKeys.for_revision(PROJECT_ID, revision_id)
            expected_code: str | None = None

            def pipeline(req: Any, effective: Any, net_path: Any, **kw: Any) -> Any:
                if kind in ("tool_timeout", "tool_exit"):
                    kw["runner"].run("od2trips", [], cwd=kw["workdir"], deadline=kw["deadline"])
                if kind == "outcome_gate":
                    classes = {c.vehicle_class: 1_000_000 for c in req.od_matrix}
                    return fake_outputs(req, unroutable_by_class=classes)
                return fake_build_artifacts(req, effective, net_path, **kw)

            def raise_invalid_manifest(**_: Any) -> Any:
                raise BuilderError("INTERNAL_ERROR")

            def hook(store: Any) -> None:
                if kind == "transaction":
                    raise StoreError("injected transaction failure")
                if kind == "already_failed":
                    build = store.items[(project_pk(PROJECT_ID), f"DBUILD#{DEMAND_BUILD_ID}")]
                    build["status"], build["failure"] = "FAILED", {"code": "DEMAND_BUILD_TIMEOUT"}

            world.store.before_transact = hook
            if kind == "schema":
                del wire["seed"]
                reseed_request(world, wire)
            elif kind == "precondition":
                world.store.items[(project_pk(PROJECT_ID), "AREA#area-test")]["status"] = "FAILED"
            elif kind == "semantics":
                wire["odMatrix"][0]["originZoneId"] = "zone-unknown"
                reseed_request(world, wire)
            elif kind == "trip_cap":
                world.limits = DemandLimits(total_trips(request) - 1, 7200, 900, 0.02)
            elif kind == "upload":
                world.blobs.fail_put[getattr(keys, UPLOADS[plan[1]])] = OSError("put")
            elif kind == "sigterm":
                world.blobs.fail_put[getattr(keys, UPLOADS[plan[1]])] = BuilderError(
                    "DEMAND_BUILD_TIMEOUT"
                )
                expected_code = "DEMAND_BUILD_TIMEOUT"

            patches = [patch.object(orchestrator, "build_artifacts", pipeline)]
            if kind == "manifest_invalid":
                patches.append(patch.object(orchestrator, "build_manifest", raise_invalid_manifest))
            with patches[0]:
                if len(patches) == 2:
                    with patches[1]:
                        result = run_build(world.job, world.deps)
                else:
                    result = run_build(world.job, world.deps)

            build = world.build_item()
            if kind == "none":
                assert result.status == "READY" and result.demand_revision_id == revision_id
                pointer = world.store.get_item(project_pk(PROJECT_ID), f"DEMAND#{revision_id}")
                assert pointer is not None and pointer["status"] == "READY"
                manifest = json.loads(world.blobs.objects[pointer["manifestS3Key"]])
                assert manifest["networkRevisionId"] == NETWORK_REVISION_ID
                assert manifest["zoneSetRevisionId"] == ZONE_SET_REVISION_ID
                return

            assert result.status == "FAILED" and result.error is not None
            assert build["status"] == "FAILED"
            assert build["failure"]["code"] == result.error.code
            if expected_code is not None:
                assert result.error.code == expected_code
            if kind in BEFORE_PERSISTENCE:
                assert world.ids.calls == []  # type: ignore[attr-defined]
                assert result.demand_revision_id is None
                assert (
                    "demandRevisionId" not in build["failure"] and "demandRevisionId" not in build
                )
                envelope = json.dumps(
                    to_wire(to_error_envelope(result.error, result.correlation_id))
                )
                assert "demandRevisionId" not in envelope
                assert world.pointer_items() == []
                assert world.claim_items() == []
                assert world.demand_objects() == []
            else:
                assert world.ids.calls == ["demand_revision_id"]  # type: ignore[attr-defined]
                assert events[0] == "id"  # before the first put_if_absent on Blobs
                assert result.demand_revision_id == revision_id
                assert revision_id.startswith("demand-")
                pointer = world.store.get_item(project_pk(PROJECT_ID), f"DEMAND#{revision_id}")
                assert pointer is not None and pointer["status"] == "FAILED"
                assert "GSI1PK" not in pointer and "GSI1SK" not in pointer
                assert pointer["failure"]["code"] == build["failure"]["code"]
                assert world.claim_items() == []

    check()
