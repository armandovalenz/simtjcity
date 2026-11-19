"""SaveTLSStates against the real ``sumo`` 1.28 binary on the Zona Río network (3d-sumo-scene
task 3.1, A-01). Nothing here fakes a SUMO result.

Decision recorded in ``containers/sumo-runner/README.md`` "Signal states": one ``timedEvent``
without ``source`` writes every traffic light, so the pipeline uses the source-less file.
"""

from __future__ import annotations

import subprocess
from pathlib import Path

import pytest

from simtj_runner.signals import iter_tls_states, signalized_links
from simtj_runner.sumocfg import tls_states_additional
from simtj_runner.testing.zona_rio import base_network_bytes

pytestmark = pytest.mark.sumo
END_SECONDS = 60


def _run_sumo(sumo: str, work: Path, additional: bytes, name: str) -> None:
    (work / "extra.add.xml").write_bytes(additional)
    done = subprocess.run(  # noqa: S603
        [
            sumo, "-n", name, "-a", "extra.add.xml", "--begin", "0", "--end", str(END_SECONDS),
            "--no-step-log", "true", "--no-warnings", "true", "--xml-validation", "never",
        ],
        cwd=work,
        capture_output=True,
        check=False,
    )  # fmt: skip
    assert done.returncode == 0


@pytest.fixture(scope="module")
def network(tmp_path_factory: pytest.TempPathFactory) -> Path:
    work = tmp_path_factory.mktemp("signals-sumo")
    (work / "net.xml").write_bytes(base_network_bytes())
    return work


def test_a_source_less_save_tls_states_event_writes_every_signalized_junction(
    network: Path, sumo_binaries: dict[str, str]
) -> None:
    """A-01: ``tls-states.xml`` has ``tlsState`` rows for every ``tlLogic`` of the network, one
    row per step, with the state length equal to the link count."""
    links = signalized_links(network / "net.xml")
    assert len(links) > 0
    _run_sumo(sumo_binaries["sumo"], network, tls_states_additional(), "net.xml")
    rows = list(iter_tls_states(network / "tls-states.xml"))
    assert {row.tls_id for row in rows} == set(links)
    assert {row.time for row in rows} == {float(t) for t in range(END_SECONDS)}
    assert all(len(row.state) == links[row.tls_id] for row in rows)
    per_signal = {tls_id: sum(1 for r in rows if r.tls_id == tls_id) for tls_id in links}
    assert set(per_signal.values()) == {END_SECONDS}


def test_the_per_signal_fallback_writes_the_same_rows(
    network: Path, sumo_binaries: dict[str, str]
) -> None:
    """The documented fallback (one event per sorted id) gives identical rows, so the choice of
    the source-less event loses nothing."""
    links = signalized_links(network / "net.xml")
    source_less = sorted(iter_tls_states(network / "tls-states.xml"))
    for path in network.glob("tls-states-*.xml"):
        path.unlink()
    _run_sumo(sumo_binaries["sumo"], network, tls_states_additional(sorted(links)), "net.xml")
    per_signal = sorted(
        row for n in range(len(links)) for row in iter_tls_states(network / f"tls-states-{n}.xml")
    )
    assert per_signal == source_less
