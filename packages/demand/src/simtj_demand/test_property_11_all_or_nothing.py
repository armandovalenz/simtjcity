"""Property 11 with in-memory FAKES and a FAKE ``build_artifacts`` (no SUMO runs).

Volumes are synthetic assumptions. The project-deleting rejection (X-11) is not drawn here: it
writes no ``FAILED`` pointer by design and is covered by ``test_orchestrator.py``.

Generator note: the design draws up to five builds from ``valid_demand_cases()``. All builds of a
sequence share one Zone_Set (a world holds one), so one case is drawn and each build uses one of
two seed variants of its request. Equal variants share an Input_Fingerprint (repeats); the two
variants never do.
"""

import json
import tempfile
from dataclasses import replace
from pathlib import Path
from typing import Any
from unittest.mock import patch

from hypothesis import assume, given
from hypothesis import strategies as st
from simtj_contracts import project_items_partition_value

from simtj_demand import orchestrator
from simtj_demand.aws_store import project_pk
from simtj_demand.manifest import DemandKeys, sha256_checksum
from simtj_demand.orchestrator import run_build
from simtj_demand.testing.fakes import StoreError
from simtj_demand.testing.harness import (
    PositionalIds,
    StatusWatch,
    log_blob_puts,
    total_trips,
)
from simtj_demand.testing.strategies import valid_demand_cases
from simtj_demand.testing.world import (
    PROJECT_ID,
    add_build,
    case_world,
    fake_build_artifacts,
)

UPLOADS = ("od_inputs", "vtypes", "trips", "routes", "manifest")

failure_points = st.one_of(
    st.just(("none",)),
    st.tuples(st.just("upload"), st.integers(0, 4)),
    st.tuples(st.just("upload_and_delete"), st.integers(1, 4), st.integers(0, 3)),
    st.just(("transaction",)),
    st.just(("claim_race",)),
    st.just(("build_not_active",)),
)


def test_property_11_persistence_publishes_everything_or_nothing() -> None:
    """Feature: synthetic-demand, Property 11: Persistence publishes everything or nothing.

    Validates: Requirements 6.1, 6.2, 6.3, 6.4, 6.5, 9.2, 10.5
    """

    @given(
        valid_demand_cases(),
        st.lists(st.tuples(st.integers(0, 1), failure_points), min_size=1, max_size=5),
    )
    def check(case: Any, builds: list[tuple[int, tuple[Any, ...]]]) -> None:
        request, index = case
        assume(total_trips(request) > 0)
        with tempfile.TemporaryDirectory(prefix="simtj-demand-p11-") as tmp:
            world, wire = case_world(Path(tmp), request, index)
            events: list[str] = []
            world.ids = PositionalIds(events)
            log_blob_puts(world.blobs, events)
            items_pk = project_items_partition_value(project_id=PROJECT_ID)
            watch = StatusWatch(world.store, items_pk)
            state: dict[str, Any] = {"plan": ("none",), "n": 0, "busy": False}
            real_persist = orchestrator.persist

            def spy(ctx: Any, outputs: Any, deps: Any) -> str:
                state["ctx"], state["outputs"], state["deps"] = ctx, outputs, deps
                return real_persist(ctx, outputs, deps)

            def hook(store: Any) -> None:
                kind = state["plan"][0]
                if state["busy"]:
                    return
                if kind == "transaction":
                    raise StoreError("injected transaction failure")
                if kind == "build_not_active":
                    ctx = state["ctx"]
                    build = store.items[(project_pk(PROJECT_ID), f"DBUILD#{ctx.demand_build_id}")]
                    build["status"] = "FAILED"
                    build["failure"] = {"code": "DEMAND_BUILD_TIMEOUT"}
                elif kind == "claim_race":
                    ctx = state["ctx"]
                    winner_id = f"dbuild-w{state['n']}"
                    add_build(world, winner_id, wire)
                    store.items[(project_pk(PROJECT_ID), f"DBUILD#{winner_id}")]["status"] = (
                        "BUILDING"
                    )
                    state["busy"], world.ids.winner = True, True  # type: ignore[attr-defined]
                    try:
                        real_persist(
                            replace(ctx, demand_build_id=winner_id),
                            state["outputs"],
                            state["deps"],
                        )
                    finally:
                        state["busy"], world.ids.winner = False, False  # type: ignore[attr-defined]

            world.store.before_transact = hook
            results: list[tuple[int, int, Any, int, int]] = []
            with (
                patch.object(orchestrator, "build_artifacts", fake_build_artifacts),
                patch.object(orchestrator, "persist", spy),
            ):
                for n, (variant, plan) in enumerate(builds, start=1):
                    seeded = {**wire, "seed": (wire["seed"] + variant) % 2_147_483_648}
                    job = add_build(world, f"dbuild-{1000 + n}", seeded)
                    state.update(plan=plan, n=n)
                    world.ids.build_no = n  # type: ignore[attr-defined]
                    keys = DemandKeys.for_revision(PROJECT_ID, f"demand-pbt{n}")
                    if plan[0] in ("upload", "upload_and_delete"):
                        world.blobs.fail_put[getattr(keys, UPLOADS[plan[1]])] = OSError("put")
                    if plan[0] == "upload_and_delete":
                        world.blobs.fail_delete[getattr(keys, UPLOADS[plan[2]])] = OSError("del")
                    writes_before = len(world.blobs.write_log)
                    result = run_build(job, world.deps)
                    results.append((n, variant, result, writes_before, len(world.blobs.write_log)))

            items, blobs = world.store.items, world.blobs
            pointers = {sk: i for (_, sk), i in items.items() if sk.startswith("DEMAND#")}
            claims = [i for (_, sk), i in items.items() if sk.startswith("DEMANDFP#")]
            ready = {i["demandRevisionId"]: i for i in pointers.values() if i["status"] == "READY"}

            # Every READY pointer: five objects, listed checksums, a claim naming it.
            for revision_id, pointer in ready.items():
                keys = DemandKeys.for_revision(PROJECT_ID, revision_id)
                present = [getattr(keys, name) for name in UPLOADS]
                assert all(key in blobs.objects for key in present)
                manifest_body = blobs.objects[keys.manifest]
                assert pointer["manifestChecksum"] == sha256_checksum(manifest_body)
                listed = json.loads(manifest_body)["artifacts"]
                assert {a["s3Key"] for a in listed} == set(present) - {keys.manifest}
                for artifact in listed:
                    data = blobs.objects[artifact["s3Key"]]
                    assert artifact["checksum"] == sha256_checksum(data)
                    assert artifact["bytes"] == len(data)
                assert any(c["demandRevisionId"] == revision_id for c in claims)

            # No object without a READY pointer, unless its failed delete was logged.
            logged = {line.fields["key"] for line in world.logger.of("demand.cleanup.failed")}
            for key in blobs.objects:
                if f"projects/{PROJECT_ID}/demand/" not in key:
                    continue
                revision_id = key.split("/")[3]
                if revision_id not in ready:
                    assert key in world.blobs.fail_delete and key in logged, key

            # Never overwritten.
            assert len(blobs.write_log) == len(set(blobs.write_log))

            ready_ids: dict[int, set[str]] = {}
            for n, variant, result, before, after in results:
                own = f"demand-pbt{n}"
                build = items[(project_pk(PROJECT_ID), f"DBUILD#dbuild-{1000 + n}")]
                if result.status == "READY":
                    ready_ids.setdefault(variant, set()).add(result.demand_revision_id)
                    assert build["status"] == "READY"
                    assert build["demandRevisionId"] == result.demand_revision_id
                    if result.reused:
                        assert after == before  # a reused revision wrote no object
                    elif result.demand_revision_id != own:  # lost the claim race
                        assert (project_pk(PROJECT_ID), f"DEMAND#{own}") not in items
                        assert result.demand_revision_id.endswith("w")
                else:
                    assert result.status == "FAILED" and result.error is not None
                    assert build["status"] == "FAILED"
                    assert build["failure"]["code"] == result.error.code
                    if result.demand_revision_id is not None:
                        pointer = items[(project_pk(PROJECT_ID), f"DEMAND#{own}")]
                        assert pointer["status"] == "FAILED"
                        assert "GSI1PK" not in pointer and "GSI1SK" not in pointer
                        assert pointer["failure"]["code"] == result.error.code
            assert all(len(found) == 1 for found in ready_ids.values())  # one ID per fingerprint

            assert watch.violations == []
            for (_, sk), item in items.items():
                if sk.startswith(("DEMAND#", "DEMANDFP#", "DBUILD#")):
                    assert item["ProjectItemsPK"] == items_pk, sk

    check()
