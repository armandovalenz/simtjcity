"""pytest wiring of the planning product agent (task 12.5; Requirements 13.2, 13.5, 13.7).

- ``no_network``: for the eval tests, every non-loopback socket connect fails and building a
  ``bedrock-runtime`` or ``bedrock-agentcore`` client raises, so the Recorded_Model suite cannot
  reach Bedrock or AgentCore even by accident.
- ``live`` tests are skipped with reason ``live environment not configured`` unless
  ``SIMTJ_LIVE_AGENT_TESTS=1`` and the live variables are set. They never run in CI and are
  never counted as a CI pass (R-05).
- When a ``recorded-model::`` test ran, the summary prints
  ``MODEL MODE: RECORDED (not a live model)`` (13.5).

No Hypothesis settings live here: the profiles come only from the root ``conftest.py``.
"""

import os
import socket
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest

HERE = Path(__file__).resolve().parent
LIVE_VARIABLES = (
    "SIMTJ_LIVE_API_BASE_URL",
    "SIMTJ_LIVE_ACCESS_TOKEN",
    "SIMTJ_LIVE_PROJECT_ID",
    "SIMTJ_LIVE_AREA_ID",
    "SIMTJ_LIVE_SCENARIO_ID",
    "SIMTJ_LIVE_SOURCE_VERSION_ID",
)
LIVE_SKIP_REASON = "live environment not configured"
MODEL_MODE_LINE = "MODEL MODE: RECORDED (not a live model)"
_BLOCKED_CLIENTS = frozenset({"bedrock-runtime", "bedrock-agentcore"})
_RAN: dict[str, bool] = {"recorded": False}


def _ours(item: pytest.Item) -> bool:
    return HERE in Path(str(item.path)).resolve().parents


def live_configured() -> bool:
    return os.environ.get("SIMTJ_LIVE_AGENT_TESTS") == "1" and all(
        os.environ.get(name) for name in LIVE_VARIABLES
    )


def pytest_collection_modifyitems(config: pytest.Config, items: list[pytest.Item]) -> None:
    if live_configured():
        return
    skip = pytest.mark.skip(reason=LIVE_SKIP_REASON)
    for item in items:
        if _ours(item) and item.get_closest_marker("live") is not None:
            item.add_marker(skip)


def pytest_runtest_logreport(report: pytest.TestReport) -> None:
    if report.when == "call" and "recorded-model::" in report.nodeid and report.passed:
        _RAN["recorded"] = True


def pytest_terminal_summary(terminalreporter: Any) -> None:
    if _RAN["recorded"]:
        terminalreporter.write_line(MODEL_MODE_LINE)


@pytest.fixture(autouse=True)
def no_network(request: pytest.FixtureRequest, monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    """Blocks the network and Bedrock/AgentCore clients for the eval tests."""
    path = Path(str(request.node.path)).resolve()
    if "evals" not in path.parts or request.node.get_closest_marker("live") is not None:
        yield
        return
    real_connect = socket.socket.connect

    def guarded_connect(self: socket.socket, address: Any) -> Any:
        host = address[0] if isinstance(address, tuple) else None  # AF_UNIX paths are local
        if host is not None and host not in ("127.0.0.1", "::1", "localhost"):
            raise OSError("network blocked in the Recorded_Model suite")
        return real_connect(self, address)

    monkeypatch.setattr(socket.socket, "connect", guarded_connect)
    import boto3

    real_client = boto3.client

    def guarded_client(service_name: str, *args: Any, **kwargs: Any) -> Any:
        if service_name in _BLOCKED_CLIENTS:
            raise RuntimeError(f"{service_name} client blocked in the Recorded_Model suite")
        return real_client(service_name, *args, **kwargs)

    monkeypatch.setattr(boto3, "client", guarded_client)
    yield
