"""Unit tests for ``read.py`` (tasks 13.2; requirements 7.5 and 9.3).

The revision under test is published by ``run_build`` against in-memory FAKES, with the SUMO
pipeline replaced by ``fake_build_artifacts`` (no tool runs). Demand is synthetic throughout.
"""

from __future__ import annotations

from pathlib import Path

import pytest

from simtj_demand import orchestrator
from simtj_demand.aws_store import project_pk
from simtj_demand.errors import BuilderError
from simtj_demand.manifest import sha256_checksum
from simtj_demand.orchestrator import run_build
from simtj_demand.read import read_demand_revision
from simtj_demand.testing.world import PROJECT_ID, World, fake_build_artifacts, make_world


@pytest.fixture
def published(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> tuple[World, str]:
    monkeypatch.setattr(orchestrator, "build_artifacts", fake_build_artifacts)
    world = make_world(tmp_path)
    result = run_build(world.job, world.deps)
    assert result.status == "READY" and result.demand_revision_id is not None
    return world, result.demand_revision_id


def _read(world: World, revision: str):  # noqa: ANN202
    return read_demand_revision(PROJECT_ID, revision, store=world.store, blobs=world.blobs)


def test_view_carries_synthetic_and_data_label(published: tuple[World, str]) -> None:
    world, revision = published
    view = _read(world, revision)
    assert view.synthetic is True and view.data_label == "SYNTHETIC_DEMAND"
    assert view.demand_revision_id == revision
    assert view.network_revision_id == "net-0001" and view.zone_set_revision_id == "zones-0001"
    assert view.trip_count == view.routability.routed_trips
    assert {a.role for a in view.artifacts} >= {"routes"}


def test_repeated_reads_return_the_same_checksums(published: tuple[World, str]) -> None:
    world, revision = published
    first, second = _read(world, revision), _read(world, revision)
    assert first == second
    pointer = world.store.get_item(project_pk(PROJECT_ID), f"DEMAND#{revision}")
    assert pointer is not None and first.manifest_checksum == pointer["manifestChecksum"]
    assert [a.checksum for a in first.artifacts] == [a.checksum for a in second.artifacts]


def test_tampered_manifest_is_internal_error(published: tuple[World, str]) -> None:
    world, revision = published
    key = f"projects/{PROJECT_ID}/demand/{revision}/manifest.json"
    original = world.blobs.objects[key]
    world.blobs.objects[key] = original.replace(b"SYNTHETIC_DEMAND", b"SYNTHETIC_DEMANX")
    assert sha256_checksum(world.blobs.objects[key]) != sha256_checksum(original)
    with pytest.raises(BuilderError) as info:
        _read(world, revision)
    assert info.value.code == "INTERNAL_ERROR"


def test_missing_manifest_object_is_internal_error(published: tuple[World, str]) -> None:
    world, revision = published
    del world.blobs.objects[f"projects/{PROJECT_ID}/demand/{revision}/manifest.json"]
    with pytest.raises(BuilderError) as info:
        _read(world, revision)
    assert info.value.code == "INTERNAL_ERROR"


def test_failed_pointer_is_not_found(published: tuple[World, str]) -> None:
    world, revision = published
    world.store.items[(project_pk(PROJECT_ID), f"DEMAND#{revision}")]["status"] = "FAILED"
    with pytest.raises(BuilderError) as info:
        _read(world, revision)
    assert info.value.code == "NOT_FOUND"


def test_unknown_revision_is_not_found(published: tuple[World, str]) -> None:
    world, _ = published
    with pytest.raises(BuilderError) as info:
        _read(world, "demand-unknown")
    assert info.value.code == "NOT_FOUND"
