"""Skeleton, ports and SUMO-binary check tests (task 1.3)."""

from __future__ import annotations

import pytest

import simtj_runner
from simtj_runner import ports
from simtj_runner.sumo_binaries import REQUIRED_SUMO_BINARIES, require_sumo_binaries


def test_package_name() -> None:
    assert simtj_runner.PACKAGE_NAME == "simtj-sumo-runner"


@pytest.mark.parametrize("name", ["BlobStore", "RunStatusStore", "EventSink", "Engine", "Clock"])
def test_port_protocol_exists(name: str) -> None:
    assert hasattr(ports, name)


def test_sumo_binaries_fixture_logic_fails_with_empty_path(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("PATH", "")
    with pytest.raises(pytest.fail.Exception) as raised:
        require_sumo_binaries()
    assert str(raised.value) == f"SUMO binary missing: {REQUIRED_SUMO_BINARIES[0]}"


def test_sumo_binaries_names_each_missing_binary() -> None:
    present = {"sumo": "/x/sumo", "netconvert": "/x/netconvert"}
    with pytest.raises(pytest.fail.Exception) as raised:
        require_sumo_binaries(present.get)
    assert str(raised.value) == "SUMO binary missing: duarouter"


def test_sumo_binaries_returns_paths_when_all_present() -> None:
    paths = {n: f"/x/{n}" for n in REQUIRED_SUMO_BINARIES}
    assert require_sumo_binaries(paths.get) == paths
