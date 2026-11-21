"""Session fixtures for the SUMO tests: the Zona Río network, parsed once, read-only.

No Hypothesis settings here; the central profile lives in the root ``conftest.py``.
"""

import gzip
import json
from collections.abc import Iterator
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import pytest
import sumolib

from simtj_demand.logging import JsonLogger
from simtj_demand.routability import NetGraph, load_net_graph
from simtj_demand.testing.fakes import CapturingLogger
from simtj_demand.testing.log_guard import find_log_violations, record_line

REPO_ROOT = Path(__file__).resolve().parents[4]
FIXTURE_DIR = REPO_ROOT / "fixtures" / "zona-rio"
NETWORK_GZ = FIXTURE_DIR / "reference" / "network.net.xml.gz"
ZONES_GEOJSON = FIXTURE_DIR / "zones" / "zones.geojson"


@pytest.fixture(autouse=True)
def _log_sanitization_guard(monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    """Fail any test whose logger output breaks the log rules (5.5, 10.4).

    Every ``JsonLogger.log`` and FAKE ``CapturingLogger.log`` call is recorded, whatever stream or
    list it writes to, including inside ``capsys`` tests. A bad message or field already fails
    inside the logger itself; this adds the marker scan over field values. Captured stdout and
    stderr are scanned by ``pytest_runtest_makereport`` below.
    """
    sink: list[str] = []
    for logger_class in (JsonLogger, CapturingLogger):
        original = logger_class.log

        def recording(
            self: Any, level: str, message: str, _original: Any = original, **fields: Any
        ) -> None:
            _original(self, level, message, **fields)  # raises first on a bad message or field
            record_line(sink, message, level, fields)

        monkeypatch.setattr(logger_class, "log", recording)
    yield
    violations = find_log_violations("".join(sink))
    assert not violations, f"log sanitization violated: {violations}"


@pytest.hookimpl(hookwrapper=True)
def pytest_runtest_makereport(item: pytest.Item, call: pytest.CallInfo[None]) -> Iterator[None]:
    """Fail a passing test whose captured stdout or stderr breaks the log rules (5.5, 10.4).

    At teardown the report holds every captured section of setup, call and teardown. Output a
    test reads itself through ``capsys``/``capfd`` is consumed there and is not in the report.
    """
    outcome = yield
    report = outcome.get_result()  # type: ignore[attr-defined]
    if report.when != "teardown" or not report.passed:
        return
    text = "".join(content for name, content in report.sections if name.startswith("Captured"))
    violations = find_log_violations(text)
    if violations:
        report.outcome = "failed"
        report.longrepr = f"log sanitization violated in captured output: {violations}"


@dataclass(frozen=True)
class FixtureNetwork:
    net_path: Path  # decompressed once per session
    graph: NetGraph
    internal_edges: tuple[str, ...]  # non-fringe edges that allow passenger
    boundary_edges: tuple[str, ...]  # fixture zone-set gateway edges plus sumolib fringe edges


@pytest.fixture(scope="session")
def fixture_network(tmp_path_factory: pytest.TempPathFactory) -> FixtureNetwork:
    net_path = tmp_path_factory.mktemp("zona-rio-net") / "network.net.xml"
    net_path.write_bytes(gzip.decompress(NETWORK_GZ.read_bytes()))
    net = sumolib.net.readNet(str(net_path), withInternal=False, withPrograms=False)
    edges = net.getEdges(withInternal=False)
    fringe = {e.getID() for e in edges if e.is_fringe()}
    internal = sorted(e.getID() for e in edges if e.getID() not in fringe and e.allows("passenger"))
    zones = json.loads(ZONES_GEOJSON.read_text(encoding="utf-8"))
    gateways = {
        edge for feature in zones["features"] for edge in feature["properties"]["gatewayEdgeIds"]
    }
    known = {e.getID() for e in edges}
    boundary = sorted((gateways | fringe) & known)
    return FixtureNetwork(
        net_path=net_path,
        graph=load_net_graph(net_path),
        internal_edges=tuple(internal),
        boundary_edges=tuple(boundary),
    )


@pytest.fixture(scope="session")
def fixture_net(fixture_network: FixtureNetwork) -> Any:
    """The Zona Río fixture network parsed by sumolib once per session (read-only)."""
    return sumolib.net.readNet(
        str(fixture_network.net_path), withInternal=False, withPrograms=False
    )
